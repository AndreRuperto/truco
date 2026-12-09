/**
 * Robustez da Mesa do servidor: partidas inteiras com relógio falso, bots e "humanos" simulados
 * que só enxergam o que o cliente recebe (`MsgEstado`) e falam pelos mesmos métodos da MesaRoom.
 * Os humanos têm perfis: joga direito, manda lixo, some (o prazo joga por ele), cai e volta,
 * pausa, conversa, sai no meio.
 *
 * Confere a cada mensagem: nada de erro interno (`aoErro`), nenhuma carta da mão alheia vazando
 * para quem não pode ver, prazo só para quem tem o que fazer, placar igual ao do servidor, e a
 * partida sempre termina.
 *
 * Tamanho: ROBUSTEZ_MESAS (padrão 24 no CI; a execução semanal usa 300). ROBUSTEZ_SEMENTE muda o sorteio.
 */
import {
  type AcaoJogador,
  type Cadeira,
  type Carta,
  duplaDe,
  type EstadoPartida,
  idCarta,
  mulberry32,
  parceiroDe,
  quemDeveAgir,
  type RegrasMesa,
} from '@truco/engine';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Mesa } from '../src/mesa/Mesa';
import { FALAS, type MsgEstado, SINAIS } from '../src/mesa/protocolo';
import { TEMPOS } from './mesa-helpers';

const MESAS = Number(process.env.ROBUSTEZ_MESAS ?? 24);
const SEMENTE = Number(process.env.ROBUSTEZ_SEMENTE ?? 20261209);
const PASSO_MS = 25;
/** Tempo simulado máximo por partida: muito acima do que uma partida com prazos curtos leva. */
const LIMITE_MS = 6 * 60 * 60 * 1000;

type PerfilHumano = 'joga' | 'lixo' | 'ausente' | 'instavel' | 'conversa' | 'sai';
const PERFIS: readonly PerfilHumano[] = ['joga', 'lixo', 'ausente', 'instavel', 'conversa', 'sai'];

function todasAsRegras(): RegrasMesa[] {
  const out: RegrasMesa[] = [];
  for (const variante of ['paulista', 'mineiro'] as const)
    for (const pontuacao of ['1-3-6-9-12', '2-4-8-10-12'] as const)
      for (const maoDe10 of [false, true])
        for (const maoDe11 of ['off', 'onzeAOnze'] as const)
          for (const familia of ['off', 'aberta', 'fechada'] as const)
            for (const maoLimpa of variante === 'mineiro' ? [false, true] : [false])
              out.push({ variante, pontuacao, maoDe10, maoDe11, familia, maoLimpa });
  return out;
}
const REGRAS = todasAsRegras();

/** Lixo que um cliente adulterado (ou com bug) pode mandar. */
const LIXO: unknown[] = [
  null,
  undefined,
  42,
  'truco',
  [],
  {},
  { tipo: 'jogar' },
  { tipo: 'jogar', indice: 99 },
  { tipo: 'jogar', indice: -1 },
  { tipo: 'jogar', indice: 0.5 },
  { tipo: 'jogar', indice: '0' },
  { tipo: 'jogar', indice: 0, cadeira: 3 },
  { tipo: 'truco', cadeira: 1 },
  { tipo: 'aceitar' },
  { tipo: 'mao10', jogar: 'sim' },
  { tipo: 'distribuir', modo: 'porDentro' },
  { tipo: 'embaralhar', bits: new Array(5000).fill(1) },
  { tipo: 'cortar', ponto: 1e9 },
  { tipo: 'conferir', conferir: 1 },
  { tipo: 'monte', baralho: [] },
  { tipo: '__proto__' },
  JSON.parse('{"__proto__":{"admin":true},"tipo":"truco"}'),
];

interface Humano {
  id: string;
  perfil: PerfilHumano;
  conectado: boolean;
  saiu: boolean;
}

/** Cartas visíveis a todos na mão atual (o vazamento só conta o que não é público). */
function publicas(s: EstadoPartida): Set<string> {
  const ids = new Set<string>();
  if (s.ritual) for (const c of s.ritual.abertas) ids.add(idCarta(c));
  const m = s.mao;
  if (!m) return ids;
  for (const c of m.abertasNoCorte) ids.add(idCarta(c));
  for (const f of m.familias) if (f.tipo === 'aberta' || f.conferida !== null) for (const c of f.cartas) ids.add(idCarta(c));
  for (const j of [...m.mesa, ...m.rodadasJogadas.flat()]) if (!j.coberta) ids.add(idCarta(j.carta));
  return ids;
}

function cartasEm(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) cartasEm(x, out);
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.valor === 'string' && typeof o.naipe === 'string') out.add(idCarta(o as unknown as Carta));
    for (const x of Object.values(o)) cartasEm(x, out);
  }
  return out;
}

interface Caso {
  semente: number;
  regras: RegrasMesa;
  nivelBot: 'facil' | 'dificil';
  perfis: PerfilHumano[];
  semLimiteDeTempo: boolean;
}

function descrever(c: Caso): string {
  const r = c.regras;
  return `semente=${c.semente} regras=${r.variante}/${r.pontuacao}/m10:${r.maoDe10}/m11:${r.maoDe11}/fam:${r.familia}/limpa:${r.maoLimpa} bots=${c.nivelBot} humanos=${c.perfis.join(',')} semLimite=${c.semLimiteDeTempo}`;
}

/** Roda uma mesa até o fim; devolve as falhas encontradas (vazio = passou). */
function rodarMesa(caso: Caso): { falhas: string[]; terminou: boolean; msgs: number } {
  const rand = mulberry32(caso.semente);
  const falhas: string[] = [];
  const falhar = (m: string) => {
    if (falhas.length < 5) falhas.push(m);
  };
  const ultimo = new Map<string, MsgEstado>();
  let terminou = false;
  let msgs = 0;
  let mesa!: Mesa;

  mesa = new Mesa({
    regras: caso.regras,
    nivelBot: caso.nivelBot,
    humanosEsperados: caso.perfis.length,
    rand: mulberry32(caso.semente ^ 0x5eed),
    tempos: TEMPOS,
    semLimiteDeTempo: caso.semLimiteDeTempo,
    // Sem interceptação: um sinal visto pelo adversário seria vazamento legítimo.
    chanceInterceptarSinal: 0,
    chanceFalaBot: 0.2,
    aoErro: (e) => falhar(`aoErro: ${e instanceof Error ? e.stack?.split('\n').slice(0, 4).join(' | ') : String(e)}`),
    aoTerminar: () => {
      terminou = true;
    },
    enviar: (id, tipo, payload) => {
      if (tipo !== 'estado') return;
      msgs++;
      const msg = payload as MsgEstado;
      ultimo.set(id, msg);
      const s = mesa.partida;
      if (!s || !msg.visao) return;
      const c = msg.minhaCadeira;
      // Placar e fase do cliente são os do servidor.
      if (msg.visao.placar.join() !== s.placar.join()) falhar(`placar do cliente ${msg.visao.placar} ≠ servidor ${s.placar}`);
      // Prazo só para quem precisa agir (ou na janela de família, para quem pode pedir).
      if (msg.prazo && !msg.janelaFamilia) {
        const devem = quemDeveAgir(s);
        for (const k of msg.prazo.cadeiras) if (!devem.includes(k)) falhar(`prazo para a cadeira ${k}, que não deve agir (fase ${s.fase})`);
      }
      // As ações oferecidas são da própria cadeira.
      if (msg.minhasAcoes.some((a) => a.cadeira !== c)) falhar(`minhasAcoes da cadeira ${c} traz ação de outra cadeira`);
      // Vazamento: nenhuma carta da mão de outra cadeira aparece na mensagem (fora a mão do parceiro na mão de 10).
      const m = s.mao;
      if (m) {
        const { ultimaMao: _u, ...visaoAtual } = msg.visao;
        const vistas = cartasEm({ ...msg, visao: visaoAtual });
        const livres = publicas(s);
        for (const o of [0, 1, 2, 3] as Cadeira[]) {
          const parceiroVisivel = o === parceiroDe(c) && m.tipo === 'mao10' && m.duplaNoDez === duplaDe(c);
          if (o === c || parceiroVisivel) continue;
          for (const carta of m.maos[o]) {
            const id = idCarta(carta);
            if (vistas.has(id) && !livres.has(id)) falhar(`cadeira ${c} recebeu a carta ${id} da mão da cadeira ${o} (fase ${s.fase})`);
          }
        }
      }
    },
  });

  const humanos: Humano[] = caso.perfis.map((perfil, i) => ({ id: `h${i}`, perfil, conectado: true, saiu: false }));
  for (const h of humanos) mesa.sentar(h.id, `Humano ${h.id}`);
  if (!mesa.iniciada) falhar('a mesa não começou com todos os humanos sentados');

  const sorteio = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const agir = (h: Humano) => {
    const msg = ultimo.get(h.id);
    const acoes: AcaoJogador[] = msg?.minhasAcoes ?? [];
    const acaoBoa = () => {
      if (acoes.length) mesa.acao(h.id, sorteio(acoes));
      else if (msg?.janelaFamilia && rand() < 0.5) mesa.semFamilia(h.id);
    };
    switch (h.perfil) {
      case 'joga':
        if (rand() < 0.3) acaoBoa();
        break;
      case 'lixo':
        if (rand() < 0.3) mesa.acao(h.id, sorteio(LIXO));
        else if (rand() < 0.1) mesa.acao(h.id, { tipo: sorteio(['truco', 'aceitar', 'correr', 'aumentar', 'familia', 'mostrar', 'abrir3', 'dar3', 'devolver', 'passarCorte']) });
        else if (rand() < 0.2) acaoBoa();
        break;
      case 'ausente':
        break;
      case 'instavel':
        if (h.conectado && rand() < 0.01) {
          h.conectado = false;
          mesa.desconectar(h.id);
        } else if (!h.conectado && rand() < 0.02) {
          h.conectado = true;
          mesa.reconectar(h.id);
          mesa.sincronizar(h.id);
        } else if (h.conectado && rand() < 0.004) mesa.pausar(h.id);
        else if (h.conectado && rand() < 0.02) mesa.retomar(h.id);
        else if (h.conectado && rand() < 0.3) acaoBoa();
        break;
      case 'conversa':
        if (rand() < 0.05) mesa.sinal(h.id, sorteio([...SINAIS, 'zapzap', null]));
        if (rand() < 0.05) mesa.fala(h.id, sorteio([...FALAS, 'palavrão', 7]));
        if (rand() < 0.03) mesa.provocar(h.id, sorteio([0, 1, 2, 3, 9, -1, 'x']));
        if (rand() < 0.03) mesa.batida(h.id, sorteio([0, 0.5, 1, 7, NaN, 'forte']));
        if (rand() < 0.03) mesa.chat(h.id, sorteio(['bora', '', 'x'.repeat(5000), { texto: 'oi' }]));
        if (rand() < 0.3) acaoBoa();
        break;
      case 'sai':
        if (!h.saiu && rand() < 0.002) {
          h.saiu = true;
          mesa.sair(h.id);
        } else if (!h.saiu && rand() < 0.3) acaoBoa();
        break;
    }
  };

  for (let t = 0; t < LIMITE_MS && !terminou; t += PASSO_MS) {
    for (const h of humanos) if (!h.saiu) agir(h);
    vi.advanceTimersByTime(PASSO_MS);
  }
  // Na mesa sem limite de tempo, um humano conectado que nunca joga trava a partida de propósito.
  const podeTravar = caso.semLimiteDeTempo && humanos.some((h) => h.perfil === 'ausente' || (h.perfil === 'instavel' && h.conectado));
  if (!terminou && !podeTravar) falhar(`a partida não terminou em ${LIMITE_MS / 3_600_000} h de tempo simulado (fase ${mesa.partida?.fase})`);
  // Depois do fim, o servidor continua respondendo e não aceita jogadas.
  if (terminou) for (const h of humanos) if (!h.saiu) mesa.acao(h.id, { tipo: 'jogar', indice: 0 });
  mesa.dispose();
  return { falhas: falhas.map((f) => `${f}\n  ${descrever(caso)}`), terminou, msgs };
}

describe('robustez da mesa do servidor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test(`${MESAS} mesas sorteadas (regras, bots, 1 a 4 humanos com perfis): nenhuma falha`, () => {
    const sorteio = mulberry32(SEMENTE);
    const falhas: string[] = [];
    const vistos = new Set<string>();
    let terminadas = 0;
    for (let i = 0; i < MESAS; i++) {
      const nHumanos = 1 + Math.floor(sorteio() * 4);
      const perfis = Array.from({ length: nHumanos }, () => PERFIS[Math.floor(sorteio() * PERFIS.length)]);
      // Garante que cada perfil aparece cedo, mesmo com poucas mesas.
      perfis[0] = PERFIS[i % PERFIS.length];
      for (const p of perfis) vistos.add(p);
      const caso: Caso = {
        semente: Math.floor(sorteio() * 2 ** 31),
        regras: REGRAS[Math.floor(sorteio() * REGRAS.length)],
        nivelBot: sorteio() < 0.5 ? 'facil' : 'dificil',
        perfis,
        semLimiteDeTempo: sorteio() < 0.15,
      };
      const r = rodarMesa(caso);
      if (r.terminou) terminadas++;
      falhas.push(...r.falhas);
      if (falhas.length >= 8) break;
    }
    console.info(`[robustez] mesas: ${terminadas}/${MESAS} terminaram; perfis: ${[...vistos].join(',')}`);
    expect(falhas, falhas.join('\n\n')).toEqual([]);
    expect(vistos.size).toBe(PERFIS.length);
  }, 900_000);

  test('quatro humanos ausentes: o prazo joga por todos e a partida termina', () => {
    const r = rodarMesa({ semente: SEMENTE, regras: REGRAS[0], nivelBot: 'facil', perfis: ['ausente', 'ausente', 'ausente', 'ausente'], semLimiteDeTempo: false });
    expect(r.falhas, r.falhas.join('\n')).toEqual([]);
    expect(r.terminou).toBe(true);
  }, 300_000);

  test('quatro humanos mandando lixo: a mesa não quebra e termina', () => {
    const r = rodarMesa({ semente: SEMENTE + 1, regras: REGRAS[47], nivelBot: 'dificil', perfis: ['lixo', 'lixo', 'lixo', 'lixo'], semLimiteDeTempo: false });
    expect(r.falhas, r.falhas.join('\n')).toEqual([]);
    expect(r.terminou).toBe(true);
  }, 300_000);
});
