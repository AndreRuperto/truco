import { matchMaker } from '@colyseus/core';
import { Client } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { REGRAS_RANQUEADA } from '@truco/engine';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { auditoria, bloqueiosFila, participacoes, partidas } from '../src/banco/schema';
import { LimiteTaxa } from '../src/auth/limite';
import { FilaRoom } from '../src/FilaRoom';
import { MesaRoom } from '../src/MesaRoom';
import { chaveRegras, SAIDA_CADEIRA_PERDIDA, SAIDA_CONTA_SUSPENSA, SAIDA_PARTIDA_CANCELADA } from '../src/mesa/protocolo';
import { ratingDe } from '../src/repo/partidas';
import { itemPorId } from '../src/loja/catalogo';
import { movimentar, saldosDe } from '../src/repo/carteira';
import { comprarItem, equipar } from '../src/repo/loja';
import { criarSessao, entrarComEmail, trocarAvatar } from '../src/repo/usuarios';
import { criarServidor } from '../src/servidor';
import { type Servicos, servicosDeTeste } from '../src/servicos';
import { type BancoDeTeste, bancoDeTeste } from './banco-helpers';

let colyseus: ColyseusTestServer;
let banco: BancoDeTeste;
let servicos: Servicos;

beforeAll(async () => {
  MesaRoom.tempos = { botMs: 20, pausaMaoMs: 50, jogadaMs: 2_000, ritualMs: 300, conferirMs: 200, janelaFamiliaMs: 20, distribuicaoMs: 20 };
  FilaRoom.intervaloMs = 100;
  // A suíte cria dezenas de mesas de 127.0.0.1; o limite de 20 em 10 min (SEC-09) é testado em mesaroom-auth.test.ts.
  MesaRoom.limiteCriacao = new LimiteTaxa(10_000, 10 * 60_000);
  banco = await bancoDeTeste();
  servicos = servicosDeTeste(banco.db);
  colyseus = await boot(criarServidor(servicos));
}, 30_000);
afterEach(async () => {
  await colyseus.cleanup();
  await banco.limpar();
});
afterAll(async () => {
  await colyseus.shutdown();
  await banco.fechar();
});

const URL_TESTE = 'http://localhost:2568';

/** Usuário logado: sessão criada direto no banco e mandada como Bearer pelo SDK. */
async function logado(email: string) {
  const u = await entrarComEmail(banco.db, email);
  const token = await criarSessao(banco.db, u.id, new Date());
  const cliente = new Client(URL_TESTE);
  cliente.auth.token = token;
  return { u, token, cliente };
}

async function esperarAsync(cond: () => Promise<boolean>, ms = 5_000) {
  const t0 = Date.now();
  while (!(await cond())) {
    if (Date.now() - t0 > ms) throw new Error('tempo esgotado esperando condição');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const salasAbertas = async () => ((await (await fetch(`${URL_TESTE}/api/salas`)).json()) as { salas: any[] }).salas;

function coletor(room: { onMessage: (tipo: '*', cb: (tipo: string | number, payload: any) => void) => unknown }) {
  const msgs: Record<string, any[]> = {};
  room.onMessage('*', (tipo, payload) => {
    (msgs[String(tipo)] ??= []).push(payload);
  });
  return msgs;
}

async function esperar(cond: () => boolean, ms = 5_000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('tempo esgotado esperando condição');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('MesaRoom', () => {
  test('humano entra, bots completam e só a própria visão chega', async () => {
    const sala = await colyseus.createRoom('mesa', { variante: 'mineiro', humanos: 1 });
    const cliente = await colyseus.connectTo(sala, { nome: 'Ana' });
    const msgs = coletor(cliente);
    await esperar(() => !!msgs.estado?.some((m) => m.visao?.mao));
    const ultimo = msgs.estado.at(-1);
    expect(ultimo.minhaCadeira).toBe(0);
    expect(ultimo.cadeiras.filter((c: any) => c.tipo === 'bot')).toHaveLength(3);
    expect(JSON.stringify(ultimo)).not.toContain('"maos"');
  });

  test('cliente não consegue pôr o monte', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 1 });
    const cliente = await colyseus.connectTo(sala, { nome: 'Ana' });
    const msgs = coletor(cliente);
    cliente.send('acao', { tipo: 'monte', baralho: [] });
    await esperar(() => !!msgs.erro?.length);
    expect(msgs.erro[0]).toEqual({ mensagem: 'ação inválida' });
  });

  test('ritual pela sala: as etapas chegam sem a sorte, a visão não traz o monte e a mão sai', async () => {
    const sala = await colyseus.createRoom('mesa', { variante: 'mineiro', humanos: 1 });
    const cliente = await colyseus.connectTo(sala, { nome: 'Ana' });
    const msgs = coletor(cliente);
    await esperar(() => !!msgs.acao?.some((a) => a.tipo === 'distribuir'), 10_000);
    const tipos: string[] = msgs.acao.map((a) => a.tipo);
    expect(tipos.indexOf('passarCorte')).toBeGreaterThanOrEqual(0);
    expect(tipos.indexOf('passarCorte')).toBeLessThan(tipos.indexOf('distribuir'));
    expect(JSON.stringify(msgs.acao)).not.toMatch(/"bits"|"ponto"/);
    const dist = msgs.acao.find((a) => a.tipo === 'distribuir');
    expect(['porCima', 'porBaixo', 'subindo']).toContain(dist.modo);
    await esperar(() => !!msgs.estado?.some((m) => m.visao?.mao));
    const ultimo = msgs.estado.at(-1);
    expect(typeof ultimo.visao.qtdMonte).toBe('number');
    expect(JSON.stringify(ultimo)).not.toContain('"monte"');
  });

  test('bits mandados pelo cliente não quebram nada: ou é a vez dele e o servidor sorteia, ou é erro de vez', async () => {
    const sala = await colyseus.createRoom('mesa', { variante: 'paulista', humanos: 1 });
    const cliente = await colyseus.connectTo(sala, { nome: 'Ana' });
    const msgs = coletor(cliente);
    await esperar(() => !!msgs.estado?.some((m) => m.visao?.ritual));
    cliente.send('acao', { tipo: 'embaralhar', bits: new Array(40).fill(0) });
    await esperar(() => !!msgs.erro?.length || !!msgs.acao?.some((a) => a.cadeira === 0 && a.tipo === 'embaralhar'));
    expect(JSON.stringify(msgs.acao ?? [])).not.toMatch(/"bits"/);
  });

  test('sala cheia recusa mais gente', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 1 });
    coletor(await colyseus.connectTo(sala, { nome: 'Ana' }));
    await expect(colyseus.connectTo(sala, { nome: 'Bia' })).rejects.toThrow();
  });

  test('saída definitiva durante a partida substitui o humano por bot e mantém a mesa ativa', async () => {
    const sala = await colyseus.createRoom('mesa', { variante: 'paulista', humanos: 2 });
    const ana = await colyseus.connectTo(sala, { nome: 'Ana' });
    const mensagensAna = coletor(ana);
    const bia = await colyseus.connectTo(sala, { nome: 'Bia' });
    const mensagensBia = coletor(bia);
    await esperar(() => !!mensagensAna.estado?.some((m) => m.visao) && !!mensagensBia.estado?.some((m) => m.visao), 10_000);
    const cadeiraBia = mensagensBia.estado.at(-1).minhaCadeira;
    await bia.leave(true);
    await esperar(() => mensagensAna.estado?.some((m) => m.cadeiras?.[cadeiraBia]?.tipo === 'bot'), 10_000);
    expect(mensagensAna.estado.at(-1).cadeiras[cadeiraBia].tipo).toBe('bot');
    expect(matchMaker.getRoomById(sala.roomId)).toBeDefined();
    const antes = mensagensAna.estado.length;
    ana.send('sincronizar');
    await esperar(() => mensagensAna.estado.length > antes);
    expect(mensagensAna.estado.at(-1).cadeiras[cadeiraBia].tipo).toBe('bot');
  });

  test('sincronizar reenvia o estado', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 2 });
    const a = await colyseus.connectTo(sala, { nome: 'Ana' });
    const ma = coletor(a);
    await esperar(() => !!ma.estado?.length);
    const n = ma.estado.length;
    a.send('sincronizar');
    await esperar(() => ma.estado.length > n);
    expect(ma.estado.at(-1).minhaCadeira).toBe(0);
  });

  test('quem reservou lugar mas a partida já começou é recusado sem rejeição solta', async () => {
    const rejeicoes: unknown[] = [];
    const ouvir = (e: unknown) => rejeicoes.push(e);
    process.on('unhandledRejection', ouvir);
    try {
      const sala = await colyseus.createRoom('mesa', { humanos: 2 });
      const a = await colyseus.connectTo(sala, { nome: 'Ana' });
      const ma = coletor(a);
      const reserva = await matchMaker.joinById(sala.roomId, { nome: 'Bia' });
      a.send('iniciar');
      await esperar(() => !!ma.estado?.some((m) => m.visao));
      await expect(colyseus.sdk.consumeSeatReservation(reserva)).rejects.toThrow();
      await new Promise((r) => setTimeout(r, 100));
      expect(rejeicoes).toEqual([]);
    } finally {
      process.off('unhandledRejection', ouvir);
    }
  });

  test('foto de quem entra sem conta: ícone do site ou imagem válida; lixo vira null; logado usa a da conta', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 3 });
    const a = await colyseus.connectTo(sala, { nome: 'Ana', avatar: 'pronto:galo' });
    const ma = coletor(a);
    await colyseus.connectTo(sala, { nome: 'Bia', avatar: 'javascript:alert(1)' });
    const { cliente: logadoCli, u: usuario } = await logado('cid@x.com');
    await trocarAvatar(banco.db, usuario.id, 'pronto:viola');
    // a sessão é lida de novo ao entrar: a foto vem da conta, não das opções
    await logadoCli.joinById(sala.roomId, { nome: 'ignorado', avatar: 'pronto:lua' });
    await esperar(() => (ma.estado?.at(-1)?.cadeiras ?? []).filter((c: any) => c.tipo === 'humano').length === 3);
    const cads = ma.estado.at(-1).cadeiras;
    expect(cads[0].avatar).toBe('pronto:galo');
    expect(cads[2].avatar).toBeNull();
    expect(cads.find((c: any) => c.nome === 'cid').avatar).toBe('pronto:viola');
  });

  test('voz pessoal: só a conta logada dona ganha; convidado com o mesmo nome, não', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 2 });
    const a = await colyseus.connectTo(sala, { nome: 'andreruperto' });
    const ma = coletor(a);
    const { cliente } = await logado('andreruperto@x.com');
    await cliente.joinById(sala.roomId, { nome: 'qualquer' });
    await esperar(() => (ma.estado?.at(-1)?.cadeiras ?? []).filter((c: any) => c.tipo === 'humano').length === 2);
    const cads = ma.estado.at(-1).cadeiras;
    expect(cads[0]).toMatchObject({ nome: 'andreruperto', voz: null });
    expect(cads[2]).toMatchObject({ voz: 'andre' });
  });

  test('dois humanos ficam parceiros', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 2 });
    const a = await colyseus.connectTo(sala, { nome: 'Ana' });
    const ma = coletor(a);
    const b = await colyseus.connectTo(sala, { nome: 'Bia' });
    const mb = coletor(b);
    await esperar(() => !!ma.estado?.length && !!mb.estado?.length);
    expect(ma.estado.at(-1).minhaCadeira).toBe(0);
    expect(mb.estado.at(-1).minhaCadeira).toBe(2);
  });

  test('quatro humanos ocupam cadeiras distintas, recebem visões privadas e iniciam juntos', async () => {
    const sala = await colyseus.createRoom('mesa', { variante: 'paulista', humanos: 4 });
    const nomes = ['Ana', 'Bia', 'Cid', 'Duda'];
    const clientes = [];
    const mensagens: ReturnType<typeof coletor>[] = [];
    for (const nome of nomes) {
      const cliente = await colyseus.connectTo(sala, { nome });
      clientes.push(cliente);
      mensagens.push(coletor(cliente));
    }
    await esperar(() => mensagens.every((m) => m.estado?.some((e) => e.visao?.mao)), 10_000);
    const estados = mensagens.map((m) => m.estado.at(-1));
    expect(new Set(estados.map((e) => e.minhaCadeira)).size).toBe(4);
    expect(estados.every((e) => e.cadeiras.filter((c: any) => c.tipo === 'humano').length === 4)).toBe(true);
    for (const estado of estados) {
      expect(estado.visao.cadeira).toBe(estado.minhaCadeira);
      expect(estado.visao.mao.minhaMao).toHaveLength(3);
      expect(estado.visao.mao.maoParceiro).toBeNull();
      expect(JSON.stringify(estado)).not.toContain('"maos"');
    }
    expect(clientes.every((cliente) => cliente.roomId === sala.roomId)).toBe(true);
  });

  test('mesa de quatro humanos continua quando um sai e é substituído por bot', async () => {
    const sala = await colyseus.createRoom('mesa', { variante: 'paulista', humanos: 4 });
    const ana = await colyseus.connectTo(sala, { nome: 'Ana' });
    const mensagensAna = coletor(ana);
    const bia = await colyseus.connectTo(sala, { nome: 'Bia' });
    const mensagensBia = coletor(bia);
    const cid = await colyseus.connectTo(sala, { nome: 'Cid' });
    const mensagensCid = coletor(cid);
    const duda = await colyseus.connectTo(sala, { nome: 'Duda' });
    const mensagensDuda = coletor(duda);

    const mensagens = [mensagensAna, mensagensBia, mensagensCid, mensagensDuda];
    await esperar(() => mensagens.every((m) => m.estado?.some((e) => e.visao?.mao)), 10_000);
    const cadeiraBia = mensagensBia.estado.at(-1).minhaCadeira;
    await bia.leave(true);

    await esperar(() =>
      [mensagensAna, mensagensCid, mensagensDuda].every((m) =>
        m.estado?.some((e) => e.cadeiras?.[cadeiraBia]?.tipo === 'bot')
      ), 10_000);

    for (const m of [mensagensAna, mensagensCid, mensagensDuda]) {
      const e = m.estado.at(-1);
      expect(e.cadeiras[cadeiraBia].tipo).toBe('bot');
      expect(e.cadeiras.filter((c: any) => c.tipo === 'humano')).toHaveLength(3);
      expect(e.visao).not.toBeNull();
    }
    expect(matchMaker.getRoomById(sala.roomId)).toBeDefined();

    // A sala ainda responde a pedidos de sincronização dos três sobreviventes.
    for (const [cliente, m] of [
      [ana, mensagensAna], [cid, mensagensCid], [duda, mensagensDuda],
    ] as const) {
      const antes = m.estado.length;
      cliente.send('sincronizar');
      await esperar(() => m.estado.length > antes);
      expect(m.estado.at(-1).cadeiras[cadeiraBia].tipo).toBe('bot');
    }
  });

  test('matchmaking separa por variante, humanos e nível do bot', async () => {
    const a = await colyseus.sdk.joinOrCreate('mesa', { variante: 'mineiro', humanos: 2, nivelBot: 'facil', nome: 'Ana' });
    coletor(a);
    const b = await colyseus.sdk.joinOrCreate('mesa', { variante: 'paulista', humanos: 2, nome: 'Bia' });
    coletor(b);
    expect(b.roomId).not.toBe(a.roomId);
    const c = await colyseus.sdk.joinOrCreate('mesa', { variante: 'mineiro', humanos: 2, nivelBot: 'dificil', nome: 'Cid' });
    coletor(c);
    expect(c.roomId).not.toBe(a.roomId);
    const d = await colyseus.sdk.joinOrCreate('mesa', { variante: 'mineiro', humanos: 2, nivelBot: 'facil', nome: 'Duda' });
    coletor(d);
    expect(d.roomId).toBe(a.roomId);
  });

  test('matchmaking separa por regras (chaveRegras) e a sala guarda a chave recalculada', async () => {
    const regras = { pontuacao: '1-3-6-9-12', maoDe10: false, maoDe11: 'onzeAOnze', familia: 'off', maoLimpa: false } as const;
    const chave = chaveRegras({ variante: 'paulista', ...regras }, 0);
    const a = await colyseus.sdk.joinOrCreate('mesa', { variante: 'paulista', humanos: 2, nivelBot: 'facil', regras, chaveRegras: chave, nome: 'Ana' });
    coletor(a);
    // Família não existe no paulista: as regras diferentes são a mão de 11.
    const outras = { ...regras, maoDe10: true } as const;
    const b = await colyseus.sdk.joinOrCreate('mesa', {
      variante: 'paulista',
      humanos: 2,
      nivelBot: 'facil',
      regras: outras,
      chaveRegras: chaveRegras({ variante: 'paulista', ...outras }, 0),
      nome: 'Bia',
    });
    coletor(b);
    expect(b.roomId).not.toBe(a.roomId);
    const c = await colyseus.sdk.joinOrCreate('mesa', { variante: 'paulista', humanos: 2, nivelBot: 'facil', regras, chaveRegras: chave, nome: 'Cid' });
    const mc = coletor(c);
    expect(c.roomId).toBe(a.roomId);
    await esperar(() => !!mc.estado?.length);
    expect(mc.estado.at(-1).regras).toEqual({ variante: 'paulista', ...regras });
  });

  test('chave mentirosa na criação é corrigida: quem pede as regras reais entra na sala', async () => {
    const regras = { pontuacao: '2-4-8-10-12', maoDe10: true, maoDe11: 'off', familia: 'fechada', maoLimpa: false } as const;
    const a = await colyseus.sdk.joinOrCreate('mesa', { variante: 'mineiro', humanos: 2, nivelBot: 'facil', regras, chaveRegras: 'mentira', nome: 'Ana' });
    coletor(a);
    const b = await colyseus.sdk.joinOrCreate('mesa', {
      variante: 'mineiro',
      humanos: 2,
      nivelBot: 'facil',
      regras,
      chaveRegras: chaveRegras({ variante: 'mineiro', ...regras }, 0),
      nome: 'Bia',
    });
    coletor(b);
    expect(b.roomId).toBe(a.roomId);
  });

  test('mão limpa não se mistura com mesa mineira comum', async () => {
    const comum = { pontuacao: '2-4-8-10-12', maoDe10: true, maoDe11: 'off', familia: 'fechada', maoLimpa: false } as const;
    const limpa = { ...comum, maoLimpa: true } as const;
    const entrar = (regras: typeof comum | typeof limpa, nome: string) =>
      colyseus.sdk.joinOrCreate('mesa', {
        variante: 'mineiro',
        humanos: 2,
        nivelBot: 'facil',
        regras,
        chaveRegras: chaveRegras({ variante: 'mineiro', ...regras }, 0),
        nome,
      });
    const a = await entrar(limpa, 'Ana');
    const ma = coletor(a);
    const b = await entrar(comum, 'Bia');
    coletor(b);
    expect(b.roomId).not.toBe(a.roomId);
    const c = await entrar(limpa, 'Cid');
    coletor(c);
    expect(c.roomId).toBe(a.roomId);
    await esperar(() => !!ma.estado?.length);
    expect(ma.estado.at(-1).regras).toEqual({ variante: 'mineiro', ...limpa });
  });

  test('cliente que inunda mensagens é desconectado', async () => {
    const sala = await colyseus.createRoom('mesa', { humanos: 1 });
    expect(sala.maxMessagesPerSecond).toBe(20);
    const a = await colyseus.connectTo(sala, { nome: 'Ana' });
    coletor(a);
    let saiu = false;
    a.onLeave(() => {
      saiu = true;
    });
    for (let i = 0; i < 50; i++) a.send('fala', 'boa');
    await esperar(() => saiu);
  });

  test('quem omite os campos do filtro procura a sala padrão, não qualquer sala', async () => {
    const a = await colyseus.sdk.joinOrCreate('mesa', { variante: 'mineiro', humanos: 2, nivelBot: 'dificil', nome: 'Ana' });
    coletor(a);
    const b = await colyseus.sdk.joinOrCreate('mesa', { nome: 'Bia' });
    const mb = coletor(b);
    expect(b.roomId).not.toBe(a.roomId);
    await esperar(() => !!mb.estado?.length);
    expect(mb.estado.at(-1).regras.variante).toBe('paulista');
    const [sala] = await matchMaker.query({ roomId: a.roomId });
    expect(sala.metadata).toMatchObject({ modo: 'desafio', variante: 'mineiro', humanos: 2, nivelBot: 'dificil' });
  });

  test('cliente não cria mesa ranqueada', async () => {
    await expect(colyseus.sdk.create('mesa', { modo: 'ranqueada', nome: 'Ana' })).rejects.toThrow(/fila/);
  });

  test('iniciar antes de lotar tranca a sala', async () => {
    const a = await colyseus.sdk.joinOrCreate('mesa', { humanos: 2, nome: 'Ana' });
    const ma = coletor(a);
    await esperar(() => !!ma.estado?.length);
    a.send('iniciar');
    const sala = colyseus.getRoomById(a.roomId);
    await esperar(() => sala.locked);
    const b = await colyseus.sdk.joinOrCreate('mesa', { humanos: 2, nome: 'Bia' });
    coletor(b);
    expect(b.roomId).not.toBe(a.roomId);
  });
});

describe('contas, privadas e HTTP no mesmo servidor', () => {
  test('/saude e /api/config respondem na porta do Colyseus', async () => {
    expect((await fetch(`${URL_TESTE}/saude`)).status).toBe(200);
    expect(await (await fetch(`${URL_TESTE}/api/config`)).json()).toEqual({ google: null, emailTeste: true });
  });

  test('logado senta com o apelido da conta e a partida é gravada ao começar', async () => {
    const ana = await logado('ana@x.com');
    const sala = await ana.cliente.joinOrCreate('mesa', { humanos: 1, nome: 'Outro Nome' });
    const m = coletor(sala);
    await esperar(() => !!m.estado?.some((x) => x.visao));
    expect(m.estado.at(-1).cadeiras[0].nome).toBe('ana');
    expect(m.estado.at(-1).modo).toBe('classica');
    await esperarAsync(async () => (await banco.db.select().from(participacoes)).length === 4);
    const [p] = await banco.db.select().from(participacoes).where(eq(participacoes.usuarioId, ana.u.id));
    expect(p).toMatchObject({ cadeira: 0, humano: true, nome: 'ana' });
  });

  test('logado que cria mesa casual aparece em /api/salas com o apelido, não com o nome enviado', async () => {
    const ana = await logado('ana@x.com');
    const sala = await ana.cliente.joinOrCreate('mesa', { humanos: 2, nome: 'Impostor' });
    coletor(sala);
    await esperarAsync(async () => (await salasAbertas()).some((s) => s.id === sala.roomId));
    expect((await salasAbertas()).find((s) => s.id === sala.roomId)?.dono).toBe('ana');
  });

  test('token de sessão inválido entra como convidado', async () => {
    const c = new Client(URL_TESTE);
    c.auth.token = 'inventado';
    const sala = await c.joinOrCreate('mesa', { humanos: 1, nome: 'Convidado' });
    const m = coletor(sala);
    await esperar(() => !!m.estado?.length);
    expect(m.estado.at(-1).cadeiras[0].nome).toBe('Convidado');
  });

  test('mesa privada: fora da lista e do joinOrCreate, entra por código e tem chat', async () => {
    const a = await colyseus.sdk.create('mesa', { modo: 'privada', humanos: 2, nome: 'Ana' });
    const ma = coletor(a);
    await esperar(() => !!ma.estado?.length);
    expect(ma.estado.at(-1).modo).toBe('privada');
    expect((await salasAbertas()).map((s) => s.id)).not.toContain(a.roomId);
    // Mesa privada só nasce por `create` e se entra por `joinById`; `joinOrCreate`/`join` recusam.
    await expect(colyseus.sdk.joinOrCreate('mesa', { modo: 'privada', humanos: 2, nome: 'Cid' })).rejects.toThrow(/privada/);
    await expect(colyseus.sdk.join('mesa', { modo: 'privada', humanos: 2, nome: 'Cid' })).rejects.toThrow(/privada/);

    const b = await colyseus.sdk.joinById(a.roomId, { nome: 'Bia' });
    const mb = coletor(b);
    await esperar(() => !!mb.estado?.length);
    a.send('chat', '  oi\u0007 pessoal ');
    await esperar(() => !!mb.chat?.length);
    expect(mb.chat[0]).toEqual({ de: 0, nome: 'Ana', texto: 'oi pessoal' });
  });

  test('denunciar (F6.5): logado denuncia outro humano; vai para a auditoria e a resposta volta só para quem denunciou', async () => {
    const ana = await logado('ana-denuncia@x.com');
    const bia = await logado('bia-denuncia@x.com');
    const a = await ana.cliente.create('mesa', { modo: 'privada', humanos: 2 });
    const ma = coletor(a);
    await esperar(() => !!ma.estado?.length);
    const b = await bia.cliente.joinById(a.roomId, {});
    const mb = coletor(b);
    await esperar(() => !!mb.estado?.length);
    await esperar(() => ma.estado.at(-1).cadeiras.some((c: { nome?: string }) => c?.nome === bia.u.apelido));
    const cadeiraBia = ma.estado.at(-1).cadeiras.findIndex((c: { nome?: string }) => c?.nome === bia.u.apelido);
    a.send('denunciar', { cadeira: cadeiraBia, motivo: 'xingou' });
    await esperar(() => !!ma.denuncia?.length);
    expect(ma.denuncia[0]).toEqual({ resultado: 'ok' });
    a.send('denunciar', { cadeira: cadeiraBia, motivo: 'de novo' });
    await esperar(() => ma.denuncia.length >= 2);
    expect(ma.denuncia[1]).toEqual({ resultado: 'repetida' });
    a.send('denunciar', { cadeira: 'x' });
    await esperar(() => ma.denuncia.length >= 3);
    expect(ma.denuncia[2]).toEqual({ resultado: 'invalida' });
    expect(mb.denuncia).toBeUndefined();
    await esperarAsync(async () => (await banco.db.select().from(auditoria).where(eq(auditoria.adminId, ana.u.id))).length === 1);
    const [linha] = await banco.db.select().from(auditoria).where(eq(auditoria.adminId, ana.u.id));
    expect(linha).toMatchObject({ acao: 'denuncia', alvoId: bia.u.id, detalhe: { cadeira: cadeiraBia, motivo: 'xingou' } });
  });

  test('provocar (moldura): os dois humanos recebem; mesa com provocações desligadas recusa', async () => {
    const a = await colyseus.sdk.create('mesa', { modo: 'privada', humanos: 2, nome: 'Ana' });
    const ma = coletor(a);
    await esperar(() => !!ma.estado?.length);
    const b = await colyseus.sdk.joinById(a.roomId, { nome: 'Bia' });
    const mb = coletor(b);
    await esperar(() => !!mb.estado?.length && ma.estado.at(-1).cadeiras.some((c: { nome?: string }) => c?.nome === 'Bia'));
    const bia = ma.estado.at(-1).cadeiras.findIndex((c: { nome?: string }) => c?.nome === 'Bia');
    expect(ma.estado.at(-1).provocacoes).toBe(true);
    a.send('provocar', { alvo: bia });
    await esperar(() => !!mb.provocacao?.length && !!ma.provocacao?.length);
    expect(mb.provocacao[0]).toMatchObject({ de: ma.estado.at(-1).minhaCadeira, para: bia, efeito: 'guardanapo' });

    const c = await colyseus.sdk.create('mesa', { modo: 'privada', humanos: 2, nome: 'Cid', provocacoes: false });
    const mc = coletor(c);
    await esperar(() => !!mc.estado?.length);
    expect(mc.estado.at(-1).provocacoes).toBe(false);
    c.send('provocar', { alvo: 1 });
    await esperar(() => !!mc.erro?.length);
    expect(mc.erro.at(-1)).toEqual({ mensagem: 'provocações desligadas nesta mesa' });
  });

  test('mesa casual esperando gente aparece em /api/salas', async () => {
    const a = await colyseus.sdk.joinOrCreate('mesa', { humanos: 2, nivelBot: 'dificil', nome: 'Ana' });
    coletor(a);
    await esperarAsync(async () => (await salasAbertas()).some((s) => s.id === a.roomId));
    expect((await salasAbertas()).find((s) => s.id === a.roomId)).toMatchObject({
      modo: 'desafio',
      variante: 'paulista',
      humanos: 2,
      nivelBot: 'dificil',
      ocupados: 1,
      dono: 'Ana',
    });
  });
});

describe('MesaRoom: abandono total, outra aba e gravações no desligamento', () => {
  test('último humano sai com a partida em andamento: a sala descartada fecha a partida como abandonada', async () => {
    const ana = await logado('ana@x.com');
    const sala = await ana.cliente.joinOrCreate('mesa', { humanos: 1 });
    const m = coletor(sala);
    await esperar(() => !!m.estado?.some((x) => x.visao));
    await esperarAsync(async () => (await banco.db.select().from(partidas)).length === 1);
    const roomId = sala.roomId;
    await sala.leave(true);
    await esperar(() => !matchMaker.getLocalRoomById(roomId));
    // O desligamento espera isto antes de fechar o banco.
    await MesaRoom.esperarGravacoes();
    const [p] = await banco.db.select().from(partidas);
    expect(p.terminadaEm).not.toBeNull();
    expect(p.abandonada).toBe(true);
  });

  test('a mesma conta não senta duas vezes na mesma mesa (outra aba)', async () => {
    const ana = await logado('ana@x.com');
    const a = await ana.cliente.create('mesa', { modo: 'privada', humanos: 2 });
    coletor(a);
    const outraAba = new Client(URL_TESTE);
    outraAba.auth.token = ana.token;
    await expect(outraAba.joinById(a.roomId, {})).rejects.toThrow(/já está nesta mesa/);
    const bia = await logado('bia@x.com');
    const b = await bia.cliente.joinById(a.roomId, {});
    coletor(b);
    expect(b.roomId).toBe(a.roomId);
  });
});

describe('fila ranqueada', () => {
  const FILA_1X1 = { variante: 'paulista', formato: '1x1' };

  test('convidado não entra na fila', async () => {
    await expect(colyseus.sdk.joinOrCreate('fila', FILA_1X1)).rejects.toThrow(/entre na sua conta/);
  });

  test('1x1: pareados numa mesa ranqueada privada com bots parceiros; abandono custa Elo e bloqueia', async () => {
    const ana = await logado('ana@x.com');
    const bia = await logado('bia@x.com');
    const fa = coletor(await ana.cliente.joinOrCreate('fila', FILA_1X1));
    const fb = coletor(await bia.cliente.joinOrCreate('fila', FILA_1X1));
    await esperar(() => !!fa.pareado?.length && !!fb.pareado?.length);

    const mesaA = await ana.cliente.consumeSeatReservation(fa.pareado[0].reserva);
    const ma = coletor(mesaA);
    const mesaB = await bia.cliente.consumeSeatReservation(fb.pareado[0].reserva);
    const mb = coletor(mesaB);
    expect(mesaA.roomId).toBe(mesaB.roomId);
    await esperar(() => !!ma.estado?.some((m) => m.visao) && !!mb.estado?.some((m) => m.visao));
    const e = ma.estado.at(-1);
    expect(e.modo).toBe('ranqueada');
    expect(e.regras).toEqual(REGRAS_RANQUEADA.paulista);
    expect(e.cadeiras.map((c: any) => c.tipo)).toEqual(['humano', 'humano', 'bot', 'bot']);
    expect([e.cadeiras[0].nome, e.cadeiras[1].nome].sort()).toEqual(['ana', 'bia']);
    expect((await salasAbertas()).map((s) => s.id)).not.toContain(mesaA.roomId);

    await mesaA.leave(true);
    await esperarAsync(async () => (await ratingDe(banco.db, ana.u.id, 'paulista')).elo === 984);
    await expect(ana.cliente.joinOrCreate('fila', FILA_1X1)).rejects.toThrow(/bloqueada/);

    await mesaB.leave(true);
    await esperarAsync(async () => (await banco.db.select().from(bloqueiosFila)).length === 2);
  });

  test('caminho feliz: 1x1 jogada até o fim (jogadas por tempo esgotado) soma Elo e aparece no ranking e no histórico', async () => {
    const tempos = MesaRoom.tempos;
    // Ninguém joga: o prazo de cada humano esgota em 5 ms e a jogada automática decide.
    MesaRoom.tempos = { botMs: 1, pausaMaoMs: 1, jogadaMs: 5, ritualMs: 5, conferirMs: 5, janelaFamiliaMs: 1, distribuicaoMs: 1 };
    try {
      const ana = await logado('ana@x.com');
      const bia = await logado('bia@x.com');
      const fa = coletor(await ana.cliente.joinOrCreate('fila', FILA_1X1));
      const fb = coletor(await bia.cliente.joinOrCreate('fila', FILA_1X1));
      await esperar(() => !!fa.pareado?.length && !!fb.pareado?.length);
      const ma = coletor(await ana.cliente.consumeSeatReservation(fa.pareado[0].reserva));
      const mb = coletor(await bia.cliente.consumeSeatReservation(fb.pareado[0].reserva));
      const fim = (m: Record<string, any[]>) => !!m.estado?.some((x) => x.visao?.fase === 'fimPartida');
      await esperar(() => fim(ma) && fim(mb), 25_000);
      await esperarAsync(async () => (await banco.db.select().from(partidas))[0]?.terminadaEm != null);

      const [p] = await banco.db.select().from(partidas);
      expect(p).toMatchObject({ ranqueada: true, abandonada: false });
      expect(p.vencedora === 0 || p.vencedora === 1).toBe(true);
      const ps = await banco.db.select().from(participacoes).where(eq(participacoes.partidaId, p.id));
      const vencedorId = ps.find((x) => x.humano && x.dupla === p.vencedora)!.usuarioId!;
      const [vencedor, perdedor] = vencedorId === ana.u.id ? [ana, bia] : [bia, ana];

      const { linhas } = (await (await fetch(`${URL_TESTE}/api/ranking/paulista`)).json()) as { linhas: any[] };
      expect(linhas.map((l) => [l.posicao, l.usuarioId, l.elo, l.pontos, l.partidas])).toEqual([
        [1, vencedor.u.id, 1016, 16, 1],
        [2, perdedor.u.id, 984, 0, 1],
      ]);
      const hist = async (token: string) =>
        ((await (await fetch(`${URL_TESTE}/api/historico`, { headers: { authorization: `Bearer ${token}` } })).json()) as { partidas: any[] })
          .partidas;
      const [hv] = await hist(vencedor.token);
      expect(hv).toMatchObject({ partidaId: p.id, ranqueada: true, venceu: true, abandonou: false, deltaElo: 16 });
      // Um truco aceito na mão de 11 pode passar dos 12.
      expect(hv.nos).toBeGreaterThanOrEqual(12);
      expect(hv.eles).toBeLessThan(hv.nos);
      const [hp] = await hist(perdedor.token);
      expect(hp).toMatchObject({ partidaId: p.id, ranqueada: true, venceu: false, abandonou: false, deltaElo: -16, nos: hv.eles, eles: hv.nos });
      expect(await banco.db.select().from(bloqueiosFila)).toEqual([]);
    } finally {
      MesaRoom.tempos = tempos;
    }
  }, 30_000);

  test('desligamento do servidor (redeploy) no meio da ranqueada: ninguém perde Elo nem é bloqueado', async () => {
    const ana = await logado('ana@x.com');
    const bia = await logado('bia@x.com');
    const fa = coletor(await ana.cliente.joinOrCreate('fila', FILA_1X1));
    const fb = coletor(await bia.cliente.joinOrCreate('fila', FILA_1X1));
    await esperar(() => !!fa.pareado?.length && !!fb.pareado?.length);
    const mesaA = await ana.cliente.consumeSeatReservation(fa.pareado[0].reserva);
    const ma = coletor(mesaA);
    const mesaB = await bia.cliente.consumeSeatReservation(fb.pareado[0].reserva);
    coletor(mesaB);
    await esperar(() => !!ma.estado?.some((m) => m.visao));
    await esperarAsync(async () => (await banco.db.select().from(partidas)).length === 1);
    // Partida já começou: a fila recusa outra aba e diz que libera quando a partida acabar.
    const outraAba = new Client(URL_TESTE);
    outraAba.auth.token = ana.token;
    await expect(outraAba.joinOrCreate('fila', FILA_1X1)).rejects.toThrow(/partida ranqueada em andamento.*libera sozinha quando ela acabar/);

    // O que o `gracefullyShutdown` do Colyseus faz com cada sala (SIGTERM).
    const roomId = mesaA.roomId;
    matchMaker.getLocalRoomById(roomId)!.onBeforeShutdown();
    await esperar(() => !matchMaker.getLocalRoomById(roomId));
    await MesaRoom.esperarGravacoes();

    const [p] = await banco.db.select().from(partidas);
    expect(p.terminadaEm).not.toBeNull();
    expect(p.abandonada).toBe(true);
    expect(await ratingDe(banco.db, ana.u.id, 'paulista')).toEqual({ elo: 1000, pontos: 0, partidas: 0 });
    expect(await ratingDe(banco.db, bia.u.id, 'paulista')).toEqual({ elo: 1000, pontos: 0, partidas: 0 });
    expect(await banco.db.select().from(bloqueiosFila)).toEqual([]);
    expect((await banco.db.select().from(participacoes)).some((x) => x.abandonou)).toBe(false);
  });

  test('pareado/em mesa ranqueada viva não entra na fila de novo (outra aba) até a mesa acabar', async () => {
    const espera = MesaRoom.esperaRanqueadaMs;
    MesaRoom.esperaRanqueadaMs = 500;
    try {
      const ana = await logado('ana@x.com');
      const bia = await logado('bia@x.com');
      const fa = coletor(await ana.cliente.joinOrCreate('fila', FILA_1X1));
      const fb = coletor(await bia.cliente.joinOrCreate('fila', FILA_1X1));
      await esperar(() => !!fa.pareado?.length && !!fb.pareado?.length);
      const outraAba = new Client(URL_TESTE);
      outraAba.auth.token = ana.token;
      // Reserva pendente: libera sozinha em segundos (a mesa começa ou é cancelada).
      await expect(outraAba.joinOrCreate('fila', FILA_1X1)).rejects.toThrow(/partida ranqueada em andamento.*tente de novo em alguns segundos/);
      // Ninguém consome a reserva: a mesa é cancelada (sem penalidade) e a conta é liberada.
      const roomId = fa.pareado[0].reserva.roomId as string;
      await esperar(() => !matchMaker.getLocalRoomById(roomId), 5_000);
      const fila = await outraAba.joinOrCreate('fila', FILA_1X1);
      coletor(fila);
      expect(await banco.db.select().from(bloqueiosFila)).toEqual([]);
    } finally {
      MesaRoom.esperaRanqueadaMs = espera;
    }
  });

  test('quem apareceu na ranqueada cancelada (o outro não veio) recebe SAIDA_PARTIDA_CANCELADA (não reconecta) e volta à fila na hora', async () => {
    const espera = MesaRoom.esperaRanqueadaMs;
    MesaRoom.esperaRanqueadaMs = 500;
    try {
      const ana = await logado('ana@x.com');
      const bia = await logado('bia@x.com');
      const fa = coletor(await ana.cliente.joinOrCreate('fila', FILA_1X1));
      const fb = coletor(await bia.cliente.joinOrCreate('fila', FILA_1X1));
      await esperar(() => !!fa.pareado?.length && !!fb.pareado?.length);
      const mesa = await ana.cliente.consumeSeatReservation(fa.pareado[0].reserva);
      coletor(mesa);
      // Como o web faz: no 4010, entra na fila de novo na hora (sem esperar a sala sumir).
      const volta = new Promise<unknown>((ok, erro) => {
        mesa.onLeave((code) => {
          if (code !== SAIDA_PARTIDA_CANCELADA) erro(new Error(`saída ${code}`));
          else ana.cliente.joinOrCreate('fila', FILA_1X1).then(ok, erro);
        });
      });
      coletor((await volta) as Parameters<typeof coletor>[0]);
      expect(await banco.db.select().from(partidas)).toEqual([]);
      await esperar(() => !matchMaker.getLocalRoomById(mesa.roomId));
    } finally {
      MesaRoom.esperaRanqueadaMs = espera;
    }
  });

  test('reserva de assento falha: ninguém recebe pareado, a mesa criada é descartada e os dois voltam à fila', async () => {
    const original = FilaRoom.reservar;
    const salas: string[] = [];
    let chamadas = 0;
    FilaRoom.reservar = async (sala, opcoes, auth) => {
      salas.push(sala.roomId);
      if (++chamadas === 2) throw new Error('falha simulada na reserva');
      return original(sala, opcoes, auth);
    };
    try {
      const ana = await logado('ana@x.com');
      const bia = await logado('bia@x.com');
      const fa = coletor(await ana.cliente.joinOrCreate('fila', FILA_1X1));
      const fb = coletor(await bia.cliente.joinOrCreate('fila', FILA_1X1));
      // 1ª tentativa falha na 2ª reserva; a rodada seguinte pareia de novo, noutra mesa.
      await esperar(() => !!fa.pareado?.length && !!fb.pareado?.length);
      expect(fa.pareado).toHaveLength(1);
      expect(fb.pareado).toHaveLength(1);
      const primeira = salas[0];
      expect(fa.pareado[0].reserva.roomId).not.toBe(primeira);
      expect(fa.pareado[0].reserva.roomId).toBe(fb.pareado[0].reserva.roomId);
      await esperar(() => !matchMaker.getLocalRoomById(primeira));
    } finally {
      FilaRoom.reservar = original;
    }
  });

  test('2x2: terceiro com o mesmo código de dupla é recusado com erro claro', async () => {
    const opcoes = { variante: 'mineiro', formato: '2x2', codigoDupla: 'trio' };
    for (const email of ['t1@x.com', 't2@x.com']) coletor(await (await logado(email)).cliente.joinOrCreate('fila', opcoes));
    const t3 = await logado('t3@x.com');
    await expect(t3.cliente.joinOrCreate('fila', opcoes)).rejects.toThrow(/código de dupla já tem dois jogadores/);
  });

  test('2x2: quem usa o mesmo código fica parceiro', async () => {
    const jogadores = [];
    for (const email of ['ana1@x.com', 'ana2@x.com', 'bia1@x.com', 'bia2@x.com']) jogadores.push(await logado(email));
    const filas: Record<string, any[]>[] = [];
    for (const [i, j] of jogadores.entries()) {
      const opcoes = { variante: 'mineiro', formato: '2x2', ...(i < 2 ? { codigoDupla: 'amigos' } : {}) };
      filas.push(coletor(await j.cliente.joinOrCreate('fila', opcoes)));
    }
    await esperar(() => filas.every((f) => !!f.pareado?.length));
    const mesas: Awaited<ReturnType<Client['consumeSeatReservation']>>[] = [];
    for (const [i, j] of jogadores.entries()) mesas.push(await j.cliente.consumeSeatReservation(filas[i].pareado[0].reserva));
    const m0 = coletor(mesas[0]);
    for (const m of mesas.slice(1)) coletor(m);
    await esperar(() => !!m0.estado?.some((x) => x.visao));
    const nomes: string[] = m0.estado.at(-1).cadeiras.map((c: any) => c.nome);
    expect(nomes.indexOf('ana1') % 2).toBe(nomes.indexOf('ana2') % 2);
    expect(nomes.indexOf('bia1') % 2).toBe(nomes.indexOf('bia2') % 2);
    expect(m0.estado.at(-1).regras).toEqual(REGRAS_RANQUEADA.mineiro);

    for (const m of mesas) await m.leave(true);
    await esperarAsync(async () => (await banco.db.select().from(bloqueiosFila)).length === 4);
  });
});

describe('queda e volta (F4.3)', () => {
  test('cair e reconectar dentro do prazo não vira abandono: a cadeira e a partida continuam', async () => {
    const ana = await logado('ana-cai@x.com');
    const sala = await ana.cliente.create('mesa', { variante: 'mineiro', humanos: 1, nome: 'Ana' });
    const msgs = coletor(sala);
    await esperar(() => !!msgs.estado?.some((m) => m.visao));
    await esperarAsync(async () => (await banco.db.select().from(participacoes).where(eq(participacoes.usuarioId, ana.u.id))).length === 1);
    const token = sala.reconnectionToken;
    // Queda (não consentida): o servidor guarda a cadeira por 300 s (onDrop + allowReconnection).
    sala.connection.close(4010, 'queda simulada');
    await new Promise((r) => setTimeout(r, 300));
    const volta = await new Client(URL_TESTE).reconnect(token);
    const msgsVolta = coletor(volta);
    await esperar(() => !!msgsVolta.estado?.some((m) => m.visao && m.minhaCadeira === 0));
    const [eu] = await banco.db.select().from(participacoes).where(eq(participacoes.usuarioId, ana.u.id));
    expect(eu.abandonou).toBe(false);
    const [p] = await banco.db.select().from(partidas).where(eq(partidas.id, eu.partidaId));
    expect(p.terminadaEm).toBeNull();
    // Contraprova: a saída consentida, essa sim, vira abandono (o teste distingue as duas).
    await volta.leave(true);
    await esperarAsync(async () => (await banco.db.select().from(participacoes).where(eq(participacoes.usuarioId, ana.u.id)))[0].abandonou);
  });

  test('quem volta depois que a revanche começou sem ele sai com SAIDA_CADEIRA_PERDIDA (não fica congelado)', async () => {
    const tempos = MesaRoom.tempos;
    // Ninguém joga: o prazo de cada humano esgota em 5 ms e a jogada automática decide.
    MesaRoom.tempos = { botMs: 1, pausaMaoMs: 1, jogadaMs: 5, ritualMs: 5, conferirMs: 5, janelaFamiliaMs: 1, distribuicaoMs: 1 };
    try {
      const sala = await new Client(URL_TESTE).create('mesa', { variante: 'mineiro', humanos: 2, nome: 'Ana', modo: 'privada' });
      const ma = coletor(sala);
      const salaBia = await new Client(URL_TESTE).joinById(sala.roomId, { nome: 'Bia' });
      await esperar(() => !!ma.estado?.some((x) => x.visao?.fase === 'fimPartida'), 25_000);
      const token = salaBia.reconnectionToken;
      // Bia cai no fim (queda, não saída): a cadeira fica guardada pelo prazo de reconexão.
      // Sem a volta automática do SDK: ela só volta depois da revanche.
      salaBia.reconnection.enabled = false;
      salaBia.connection.close(4010, 'queda simulada');
      // Dois humanos na privada: parceiros, Bia na cadeira 2.
      await esperar(() => ma.estado?.at(-1)?.cadeiras[2].conectado === false);
      sala.send('revanche');
      await esperar(() => ma.estado?.at(-1)?.cadeiras[2].tipo === 'bot' && ma.estado?.at(-1)?.visao?.fase !== 'fimPartida');

      // Sem cadeira, a volta é recusada com um código próprio (antes era aceita e nada chegava).
      await expect(new Client(URL_TESTE).reconnect(token)).rejects.toMatchObject({ code: SAIDA_CADEIRA_PERDIDA });
      await sala.leave();
    } finally {
      MesaRoom.tempos = tempos;
    }
  }, 40_000);
});

describe('conta suspensa (auditoria de segurança 2026-11-10)', () => {
  afterEach(() => MesaRoom.readmitirConta(-1));

  test('banida no meio da partida: sai da mesa com 4021 e não reconecta pelo token', async () => {
    const ana = await logado('ana-ban@x.com');
    const sala = await ana.cliente.create('mesa', { variante: 'mineiro', humanos: 1, nome: 'Ana' });
    const msgs = coletor(sala);
    await esperar(() => !!msgs.estado?.some((m) => m.visao));
    const token = sala.reconnectionToken;
    let codigo: number | null = null;
    sala.onLeave((c) => {
      codigo = c;
    });

    MesaRoom.derrubarConta(ana.u.id);
    await esperar(() => codigo !== null);
    expect(codigo).toBe(SAIDA_CONTA_SUSPENSA);
    // A cadeira não fica guardada para ela: a reconexão é recusada.
    await expect(new Client(URL_TESTE).reconnect(token)).rejects.toThrow();
    MesaRoom.readmitirConta(ana.u.id);
  });

  test('outra conta na mesma mesa não é afetada', async () => {
    const ana = await logado('ana-fica@x.com');
    const bia = await logado('bia-sai@x.com');
    const sala = await ana.cliente.create('mesa', { variante: 'mineiro', humanos: 2, nome: 'Ana', modo: 'privada' });
    const salaBia = await bia.cliente.joinById(sala.roomId, { nome: 'Bia' });
    let saiuAna = false;
    sala.onLeave(() => {
      saiuAna = true;
    });
    let codigoBia: number | null = null;
    salaBia.onLeave((c) => {
      codigoBia = c;
    });
    MesaRoom.derrubarConta(bia.u.id);
    await esperar(() => codigoBia !== null);
    expect(codigoBia).toBe(SAIDA_CONTA_SUSPENSA);
    await new Promise((r) => setTimeout(r, 200));
    expect(saiuAna).toBe(false);
    MesaRoom.readmitirConta(bia.u.id);
    await sala.leave();
  });
});

/** Logado com saldo ajustado direto no banco. */
async function logadoCom(email: string, fichas: number) {
  const r = await logado(email);
  await banco.db.transaction(async (tx) => {
    if (fichas) await movimentar(tx, r.u.id, 'fichas', fichas, 'ajuste_admin');
  });
  return r;
}

describe('mesa com cacife', () => {
  test('convidado e quem não tem saldo não entram', async () => {
    const { cliente: dono } = await logadoCom('ana@x.com', 500);
    const sala = await dono.create('mesa', { modo: 'privada', cacife: 250 });
    await expect(new Client(URL_TESTE).joinById(sala.roomId, { nome: 'Convidado' })).rejects.toThrow(/conta/);
    const { cliente: pobre } = await logadoCom('bia@x.com', 100);
    await expect(pobre.joinById(sala.roomId, {})).rejects.toThrow(/250 Fichas/);
  });

  test('dois logados viram adversários, pagam o cacife e o estado mostra o pote e o visual', async () => {
    const { u: ana, cliente: ca } = await logadoCom('ana@x.com', 7000);
    await comprarItem(banco.db, ana.id, 'verso-chita');
    await equipar(banco.db, ana.id, 'verso', 'verso-chita');
    const { u: bia, cliente: cb } = await logadoCom('bia@x.com', 1000);
    const sala = await ca.joinOrCreate('mesa', { humanos: 2, cacife: 100 });
    const ma = coletor(sala);
    const outra = await cb.joinOrCreate('mesa', { humanos: 2, cacife: 100 });
    expect(outra.roomId).toBe(sala.roomId);
    const mb = coletor(outra);
    await esperar(() => mb.estado?.at(-1)?.cacife?.efetivo === 100);
    const e = mb.estado.at(-1);
    expect(e.cacife).toEqual({ pedido: 100, efetivo: 100, pote: 200 });
    // Adversários: cadeiras 0 e 1.
    expect(e.cadeiras[0]).toMatchObject({ nome: 'ana', visual: { verso: itemPorId('verso-chita')!.visual } });
    expect(e.cadeiras[1]).toMatchObject({ nome: 'bia', tipo: 'humano' });
    expect(e.cadeiras[2].visual).toBeNull();
    expect(ma.estado.at(-1).minhaCadeira).toBe(0);
    expect((await saldosDe(banco.db, ana.id)).fichas).toBe(900);
    expect((await saldosDe(banco.db, bia.id)).fichas).toBe(900);
  });

  test('revanche depois que o outro saiu: quem saiu não é gravado nem paga o cacife da nova partida', async () => {
    const tempos = MesaRoom.tempos;
    // Ninguém joga: o prazo de cada humano esgota em 5 ms e a jogada automática decide.
    MesaRoom.tempos = { botMs: 1, pausaMaoMs: 1, jogadaMs: 5, ritualMs: 5, conferirMs: 5, janelaFamiliaMs: 1, distribuicaoMs: 1 };
    try {
      const { u: ana, cliente: ca } = await logadoCom('ana@x.com', 1000);
      const { u: bia, cliente: cb } = await logadoCom('bia@x.com', 1000);
      const sala = await ca.joinOrCreate('mesa', { humanos: 2, cacife: 100 });
      const ma = coletor(sala);
      const outra = await cb.joinOrCreate('mesa', { humanos: 2, cacife: 100 });
      await esperar(() => !!ma.estado?.some((x) => x.visao?.fase === 'fimPartida'), 25_000);
      await esperarAsync(async () => (await banco.db.select().from(partidas))[0]?.terminadaEm != null);
      const fichasBia = (await saldosDe(banco.db, bia.id)).fichas;

      // Bia fecha a aba depois do fim: a cadeira dela vira bot; Ana pede revanche sozinha.
      await outra.leave();
      await esperar(() => ma.estado?.at(-1)?.cadeiras[1].tipo === 'bot');
      sala.send('revanche');
      await esperarAsync(async () => (await banco.db.select().from(partidas)).length === 2);
      await esperar(() => ma.estado?.at(-1)?.visao?.fase !== 'fimPartida' && ma.estado?.at(-1)?.cacife?.efetivo !== undefined);

      const [, p2] = await banco.db.select().from(partidas).orderBy(partidas.id);
      const ps = await banco.db.select().from(participacoes).where(eq(participacoes.partidaId, p2.id));
      expect(ps.filter((x) => x.humano).map((x) => x.usuarioId)).toEqual([ana.id]);
      expect(ps.some((x) => x.usuarioId === bia.id)).toBe(false);
      expect((await saldosDe(banco.db, bia.id)).fichas).toBe(fichasBia);
    } finally {
      MesaRoom.tempos = tempos;
    }
  }, 40_000);

  test('joinOrCreate não junta mesas de cacifes diferentes', async () => {
    const { cliente: ca } = await logadoCom('ana@x.com', 1000);
    const { cliente: cb } = await logadoCom('bia@x.com', 1000);
    const a = await ca.joinOrCreate('mesa', { humanos: 2, cacife: 100 });
    const b = await cb.joinOrCreate('mesa', { humanos: 2, cacife: 500 });
    expect(b.roomId).not.toBe(a.roomId);
    const salas = (await (await fetch(`${URL_TESTE}/api/salas`)).json()) as { salas: { cacife: number }[] };
    expect(salas.salas.map((s) => s.cacife).sort((x, y) => x - y)).toEqual([100, 500]);
  });
});
