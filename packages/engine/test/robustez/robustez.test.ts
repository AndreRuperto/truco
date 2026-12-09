/**
 * Bateria de robustez do motor: partidas inteiras em todas as 72 combinações de regras, com
 * perfis de jogador misturados (aleatório, fácil, difícil, agressivo, medroso).
 *
 * Tamanho: ROBUSTEZ_PARTIDAS partidas por combinação (padrão 2: 144 partidas, cerca de 40 s, para o CI);
 * a execução semanal usa 50 (3.600 partidas). ROBUSTEZ_SEMENTE muda a semente base.
 * Para reproduzir uma falha: ROBUSTEZ_REPRODUZIR="<semente>" com as regras e perfis da mensagem
 * (ver `reproduzir.test.ts`).
 */
import { describe, expect, test } from 'vitest';
import { mulberry32 } from '../../src/rng';
import { coberturaVazia, FalhaRobustez, jogarPartida, nomeRegras, type Perfil, PERFIS, todasAsRegras } from './simulador';

const PARTIDAS = Number(process.env.ROBUSTEZ_PARTIDAS ?? 2);
const SEMENTE = Number(process.env.ROBUSTEZ_SEMENTE ?? 20261209);
const REGRAS = todasAsRegras();

function perfisSorteados(rand: () => number): [Perfil, Perfil, Perfil, Perfil] {
  const um = () => PERFIS[Math.floor(rand() * PERFIS.length)];
  return [um(), um(), um(), um()];
}

describe('robustez do motor', () => {
  test('as 72 combinações de regras existem e são distintas', () => {
    expect(REGRAS).toHaveLength(72);
    expect(new Set(REGRAS.map(nomeRegras)).size).toBe(72);
  });

  test(`${PARTIDAS} partidas por combinação, perfis misturados: nenhuma invariante quebra`, () => {
    const cob = coberturaVazia();
    const falhas: string[] = [];
    const sorteio = mulberry32(SEMENTE);
    for (const regras of REGRAS) {
      for (let i = 0; i < PARTIDAS; i++) {
        const semente = Math.floor(sorteio() * 2 ** 31);
        const perfis = perfisSorteados(sorteio);
        try {
          jogarPartida({ semente, regras, perfis, conferirVisaoACada: 3 }, cob);
        } catch (e) {
          if (!(e instanceof FalhaRobustez)) throw e;
          falhas.push(e.message);
          if (falhas.length >= 5) break;
        }
      }
      if (falhas.length >= 5) break;
    }
    // Mostra a cobertura no log: um zero aqui quer dizer que a bateria não visitou aquele estado.
    console.info('[robustez] cobertura do motor', JSON.stringify(cob));
    expect(falhas, falhas.join('\n\n')).toEqual([]);
    expect(cob.partidas).toBe(REGRAS.length * PARTIDAS);
    // Estados raros que a bateria precisa ter visitado para valer alguma coisa.
    for (const k of ['mao10', 'mao11', 'doze', 'correu', 'familiaPedida', 'familiaConferida', 'cangada', 'empateRodada', 'coberta', 'abrir3', 'dar3'] as const)
      expect(cob[k], `a bateria não chegou a "${k}"`).toBeGreaterThan(0);
    if (PARTIDAS >= 2) {
      expect(cob.mao10Correu, 'a bateria não chegou a "mao10Correu"').toBeGreaterThan(0);
      expect(cob.trucoNaMaoEspecial, 'a bateria não chegou a "trucoNaMaoEspecial"').toBeGreaterThan(0);
    }
  }, 600_000);

  test('cada perfil joga as quatro cadeiras sozinho (sem misturar) até o fim', () => {
    const falhas: string[] = [];
    let k = 0;
    for (const perfil of PERFIS)
      for (const regras of REGRAS.filter((_, i) => i % 6 === 0)) {
        try {
          jogarPartida({ semente: SEMENTE + k++, regras, perfis: [perfil, perfil, perfil, perfil] });
        } catch (e) {
          if (!(e instanceof FalhaRobustez)) throw e;
          falhas.push(e.message);
        }
      }
    expect(falhas, falhas.join('\n\n')).toEqual([]);
  }, 600_000);

  test('a mesma semente dá a mesma partida (falhas reproduzíveis)', () => {
    const p = { semente: SEMENTE, regras: REGRAS[37], perfis: ['dificil', 'aleatorio', 'agressivo', 'medroso'] as const };
    expect(jogarPartida(p)).toEqual(jogarPartida(p));
  });
});

describe('inteligente contra burro', () => {
  // Não é teste de regra: é um sinal de que o bot difícil decide melhor que o acaso. Se esta
  // taxa cair, algo no bot (ou na visão que ele recebe) piorou.
  test('o bot difícil vence o jogador aleatório na maioria das partidas', () => {
    const regras = REGRAS.find((r) => r.variante === 'paulista' && r.pontuacao === '1-3-6-9-12' && r.familia === 'off' && r.maoDe10 && r.maoDe11 === 'onzeAOnze')!;
    const n = Math.max(24, PARTIDAS * 10);
    let vitorias = 0;
    for (let i = 0; i < n; i++) {
      // Alterna as cadeiras para não dar vantagem a quem começa.
      const dificilNaDupla0 = i % 2 === 0;
      const perfis = (dificilNaDupla0 ? ['dificil', 'aleatorio', 'dificil', 'aleatorio'] : ['aleatorio', 'dificil', 'aleatorio', 'dificil']) as [Perfil, Perfil, Perfil, Perfil];
      const r = jogarPartida({ semente: SEMENTE * 7 + i, regras, perfis, conferirVisaoACada: 10 });
      if (r.vencedor === (dificilNaDupla0 ? 0 : 1)) vitorias++;
    }
    console.info(`[robustez] difícil × aleatório: ${vitorias}/${n}`);
    expect(vitorias / n).toBeGreaterThan(0.6);
  }, 600_000);

  // Em 09/12/2026 deu 21 de 40 no mineiro: o difícil quase empata com o fácil. O limite pega só
  // uma piora grande; melhorar o bot difícil é outra tarefa.
  test('o bot difícil não perde de lavada para o fácil', () => {
    const regras = REGRAS.find((r) => r.variante === 'mineiro' && r.pontuacao === '2-4-8-10-12' && r.familia === 'off' && !r.maoLimpa && r.maoDe10)!;
    const n = Math.max(24, PARTIDAS * 10);
    let vitorias = 0;
    for (let i = 0; i < n; i++) {
      const naDupla0 = i % 2 === 0;
      const perfis = (naDupla0 ? ['dificil', 'facil', 'dificil', 'facil'] : ['facil', 'dificil', 'facil', 'dificil']) as [Perfil, Perfil, Perfil, Perfil];
      const r = jogarPartida({ semente: SEMENTE * 11 + i, regras, perfis, conferirVisaoACada: 10 });
      if (r.vencedor === (naDupla0 ? 0 : 1)) vitorias++;
    }
    console.info(`[robustez] difícil × fácil: ${vitorias}/${n}`);
    expect(vitorias / n).toBeGreaterThan(0.35);
  }, 600_000);
});
