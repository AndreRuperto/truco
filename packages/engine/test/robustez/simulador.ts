/**
 * Simulador de partidas para os testes de robustez: joga partidas inteiras com perfis de
 * jogador diferentes e confere invariantes a cada passo. Quando algo quebra, a falha traz a
 * semente, as regras e as últimas ações, para reproduzir exatamente a mesma partida.
 */
import { acoesValidas } from '../../src/acoes';
import { botDificil } from '../../src/bots/dificil';
import { botFacil } from '../../src/bots/facil';
import { decidirEtapa } from '../../src/bots/ritual';
import { baralhoDaMesa, type Carta, idCarta } from '../../src/cartas';
import { type AcaoJogador, type Cadeira, duplaDe, type EstadoPartida, novaPartida, parceiroDe } from '../../src/estado';
import { escada, reduce } from '../../src/reducer';
import { NIVEL_MAXIMO, PONTOS_VITORIA, type RegrasMesa } from '../../src/regras';
import { cartasDaPartida, completarSorte, semSorte } from '../../src/ritual';
import { embaralhar, mulberry32 } from '../../src/rng';
import { quemDeveAgir } from '../../src/vez';
import { visaoDoJogador } from '../../src/visao';

export type Perfil = 'aleatorio' | 'facil' | 'dificil' | 'agressivo' | 'medroso';
export const PERFIS: readonly Perfil[] = ['aleatorio', 'facil', 'dificil', 'agressivo', 'medroso'];

/** As 72 combinações válidas de regras (mão limpa só existe no mineiro). */
export function todasAsRegras(): RegrasMesa[] {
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

export const nomeRegras = (r: RegrasMesa): string =>
  `${r.variante}/${r.pontuacao}/m10:${r.maoDe10 ? 's' : 'n'}/m11:${r.maoDe11}/fam:${r.familia}/limpa:${r.maoLimpa ? 's' : 'n'}`;

/** Estados raros que a bateria precisa visitar; um contador zerado indica que o teste não chegou lá. */
export interface Cobertura {
  partidas: number;
  passos: number;
  maos: number;
  mao10: number;
  mao11: number;
  doze: number;
  correu: number;
  mao10Correu: number;
  trucoNaMaoEspecial: number;
  familiaPedida: number;
  familiaConferida: number;
  cangada: number;
  empateRodada: number;
  coberta: number;
  abrir3: number;
  dar3: number;
}

export const coberturaVazia = (): Cobertura => ({
  partidas: 0, passos: 0, maos: 0, mao10: 0, mao11: 0, doze: 0, correu: 0, mao10Correu: 0, trucoNaMaoEspecial: 0,
  familiaPedida: 0, familiaConferida: 0, cangada: 0, empateRodada: 0, coberta: 0, abrir3: 0, dar3: 0,
});

export class FalhaRobustez extends Error {}

const MAX_PASSOS = 20_000;
const HISTORICO = 40;

/** Escolhe a ação de um perfil; null = o perfil não sabe, cai no aleatório. */
function decidir(perfil: Perfil, s: EstadoPartida, c: Cadeira, validas: AcaoJogador[], rand: () => number): AcaoJogador | null {
  const qualquer = () => validas[Math.floor(rand() * validas.length)];
  const preferir = (tipos: AcaoJogador['tipo'][]) => {
    const boas = validas.filter((a) => tipos.includes(a.tipo));
    return boas.length ? boas[Math.floor(rand() * boas.length)] : null;
  };
  switch (perfil) {
    case 'aleatorio':
      return qualquer();
    case 'facil':
      return botFacil(s, c);
    case 'dificil': {
      const v = visaoDoJogador(s, c);
      // Sem orçamento de tempo: o bot difícil fica determinístico (a mesma semente, a mesma partida).
      return botDificil(v, rand, { amostras: 6 }) ?? decidirEtapa(v, rand, 'dificil');
    }
    case 'agressivo':
      return (
        preferir(['truco', 'aumentar', 'aceitar', 'familia', 'abrir3', 'dar3']) ??
        validas.find((a) => a.tipo === 'mao10' && a.jogar) ??
        (validas.find((a) => a.tipo === 'conferir' && a.conferir) || null) ??
        qualquer()
      );
    case 'medroso':
      return preferir(['correr']) ?? (validas.find((a) => a.tipo === 'mao10' && !a.jogar) ?? null) ?? preferir(['jogar']) ?? qualquer();
  }
}

/** Cartas que um jogador pode legitimamente conhecer sem estarem na mão dele. */
function publicas(s: EstadoPartida): Set<string> {
  const ids = new Set<string>();
  const m = s.mao;
  if (s.ritual) for (const c of s.ritual.abertas) ids.add(idCarta(c));
  if (!m) return ids;
  for (const c of m.abertasNoCorte) ids.add(idCarta(c));
  for (const f of m.familias) if (f.tipo === 'aberta' || f.conferida !== null) for (const c of f.cartas) ids.add(idCarta(c));
  return ids;
}

/** Procura objetos-carta dentro de um valor qualquer (a visão inteira, serializável). */
function cartasNaVisao(v: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(v)) for (const x of v) cartasNaVisao(x, out);
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('valor' in o && 'naipe' in o) {
      try {
        out.add(idCarta(o as unknown as Carta));
      } catch {
        /* não era carta */
      }
    }
    for (const x of Object.values(o)) cartasNaVisao(x, out);
  }
  return out;
}

export interface Partida {
  semente: number;
  regras: RegrasMesa;
  perfis: readonly [Perfil, Perfil, Perfil, Perfil];
  /** Confere o vazamento da visão a cada quantos passos (1 = sempre). */
  conferirVisaoACada?: number;
}

export interface ResultadoPartida {
  vencedor: 0 | 1;
  placar: [number, number];
  passos: number;
}

/** Joga uma partida inteira; lança `FalhaRobustez` com tudo o que for preciso para reproduzir. */
export function jogarPartida(p: Partida, cob: Cobertura = coberturaVazia()): ResultadoPartida {
  const rand = mulberry32(p.semente);
  const baralho = baralhoDaMesa(p.regras).map(idCarta).sort();
  const historico: string[] = [];
  let s = novaPartida(p.regras);
  let passos = 0;
  let maoAnterior: EstadoPartida['mao'] = null;

  const falhar = (motivo: string): never => {
    throw new FalhaRobustez(
      [
        `${motivo}`,
        `semente=${p.semente} regras=${nomeRegras(p.regras)} perfis=${p.perfis.join(',')}`,
        `fase=${s.fase} placar=${s.placar.join('x')} passo=${passos}`,
        `últimas ações:`,
        ...historico.slice(-HISTORICO),
      ].join('\n'),
    );
  };

  while (s.fase !== 'fimPartida') {
    if (++passos > MAX_PASSOS) falhar('partida não terminou');
    const antes = s;

    if (s.fase === 'aguardandoMonte') {
      s = reduce(s, { tipo: 'monte', baralho: embaralhar(baralhoDaMesa(s.regras), rand) });
      historico.push('servidor: monte');
    } else {
      // Quem pode agir agora (fora da vez também: família na janela, conferência, cangada).
      const comAcao = ([0, 1, 2, 3] as Cadeira[]).filter((c) => acoesValidas(s, c).length > 0);
      if (comAcao.length === 0) falhar('ninguém pode agir e a partida não acabou (mesa travada)');
      // O servidor dá prazo para `quemDeveAgir`: toda cadeira com prazo precisa ter o que fazer.
      for (const c of quemDeveAgir(s)) if (!comAcao.includes(c)) falhar(`cadeira ${c} tem prazo mas nenhuma ação válida`);

      const c = comAcao[Math.floor(rand() * comAcao.length)];
      const validas = acoesValidas(s, c);
      if (validas.some((a) => a.cadeira !== c)) falhar(`acoesValidas(${c}) devolveu ação de outra cadeira`);
      let escolhida: AcaoJogador | null;
      try {
        escolhida = decidir(p.perfis[c], s, c, validas, rand);
      } catch (e) {
        falhar(`perfil ${p.perfis[c]} quebrou ao decidir: ${(e as Error).message}`);
      }
      escolhida ??= validas[Math.floor(rand() * validas.length)];
      if (escolhida.cadeira !== c) falhar(`perfil ${p.perfis[c]} decidiu pela cadeira ${escolhida.cadeira} no lugar da ${c}`);
      const acao = completarSorte(semSorte(escolhida), s, rand);
      historico.push(`${c}(${p.perfis[c]}): ${JSON.stringify(semSorte(acao))}`);
      if (historico.length > HISTORICO * 2) historico.splice(0, HISTORICO);
      try {
        s = reduce(s, acao);
      } catch (e) {
        falhar(`ação recusada pelo motor: ${(e as Error).message}`);
      }
      if (acao.tipo === 'jogar' && acao.coberta) cob.coberta++;
      if (acao.tipo === 'abrir3') cob.abrir3++;
      if (acao.tipo === 'dar3') cob.dar3++;
      if (acao.tipo === 'familia') cob.familiaPedida++;
      if (acao.tipo === 'conferir' && acao.conferir) cob.familiaConferida++;
    }

    // ---------- invariantes ----------
    for (const d of [0, 1] as const) {
      const delta = s.placar[d] - antes.placar[d];
      if (delta < 0) falhar(`placar da dupla ${d} diminuiu`);
      if (delta > 0 && s.mao === null && s.ultimaMao && s.ultimaMao.motivo !== 'familia' && !escada(s).includes(delta))
        falhar(`dupla ${d} ganhou ${delta}, fora da escada ${escada(s).join('-')}`);
    }
    if (s.fase !== 'aguardandoMonte') {
      const todas = cartasDaPartida(s).map(idCarta);
      if (new Set(todas).size !== todas.length) falhar('carta duplicada no jogo');
      if (todas.slice().sort().join() !== baralho.join()) falhar(`baralho não confere: ${todas.length} de ${baralho.length} cartas`);
    }
    const m = s.mao;
    if (m) {
      if (m.nivel < 0 || m.nivel > NIVEL_MAXIMO) falhar(`nível de aposta ${m.nivel} fora da escada`);
      if (m.maos.some((x) => x.length > 3)) falhar('alguém com mais de 3 cartas');
      if (m.nivel === NIVEL_MAXIMO && maoAnterior?.nivel !== NIVEL_MAXIMO) cob.doze++;
      if (m.cangada && !maoAnterior?.cangada) cob.cangada++;
      if (m.rodadas.length > (maoAnterior?.rodadas.length ?? 0) && m.rodadas.at(-1) === 'empate') cob.empateRodada++;
      if (!maoAnterior) {
        cob.maos++;
        if (m.tipo === 'mao10') cob.mao10++;
        if (m.tipo === 'mao11') cob.mao11++;
      }
    }
    if (antes.mao && !s.mao && s.ultimaMao) {
      const mot = s.ultimaMao.motivo;
      if (mot === 'correu') cob.correu++;
      if (mot === 'mao10Correu') cob.mao10Correu++;
      if (mot === 'trucoNaMaoEspecial') cob.trucoNaMaoEspecial++;
    }
    maoAnterior = m;

    // ---------- a visão de cada jogador não vaza cartas dos adversários ----------
    const cada = p.conferirVisaoACada ?? 1;
    if (m && passos % cada === 0) {
      const livres = publicas(s);
      for (const c of [0, 1, 2, 3] as Cadeira[]) {
        const v = visaoDoJogador(s, c);
        // Só a mão atual e o ritual: `ultimaMao` mostra a mão anterior, e as cartas voltam ao baralho.
        const vistas = cartasNaVisao({ mao: v.mao, ritual: v.ritual }, new Set());
        for (const o of [0, 1, 2, 3] as Cadeira[]) {
          // Só na mão de 10 a dupla no limite vê a mão do parceiro; fora disso ninguém vê mão alheia.
          const parceiroVisivel = o === parceiroDe(c) && m.tipo === 'mao10' && m.duplaNoDez === duplaDe(c);
          if (o === c || parceiroVisivel) continue;
          for (const carta of m.maos[o]) {
            const id = idCarta(carta);
            if (vistas.has(id) && !livres.has(id)) falhar(`a visão da cadeira ${c} mostra a carta ${id} da mão da cadeira ${o}`);
          }
        }
        // Mão de ferro: todos às cegas, nem a própria mão aparece.
        if (m.tipo === 'mao11' && v.mao?.minhaMao.some((x) => x !== null)) falhar(`mão de ferro: a cadeira ${c} vê a própria mão`);
        // Cartas jogadas cobertas só aparecem para quem jogou.
        for (const j of [...m.mesa, ...m.rodadasJogadas.flat()])
          if (j.coberta && j.cadeira !== c && vistas.has(idCarta(j.carta)) && !livres.has(idCarta(j.carta)))
            falhar(`a carta coberta da cadeira ${j.cadeira} aparece na visão da cadeira ${c}`);
      }
    }
  }

  cob.partidas++;
  cob.passos += passos;
  const vencedor = s.vencedor;
  if (vencedor === null) return falhar('fim de partida sem vencedor');
  if (s.placar[vencedor] < PONTOS_VITORIA) falhar(`vencedor com ${s.placar[vencedor]} pontos`);
  return { vencedor, placar: s.placar, passos };
}
