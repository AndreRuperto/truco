import { expect, type Locator, type Page, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assinaturaDoJogo, medirTela, type Violacao } from './checagens';
import { conhecido } from './conhecidos';

/**
 * Partidas inteiras no navegador, do início ao "fim de partida", com três jeitos de jogar:
 * - toque: toca em qualquer botão da mesa, a esmo (o "jogador burro");
 * - teclado: só Tab, Shift+Tab, Enter, Espaço e Esc;
 * - caotico: toca a esmo e, no meio, recarrega a página, cai da rede, troca a visualização,
 *   abre o manual e os painéis, volta no histórico.
 * Cada partida sorteia as regras e o tema a partir da semente. A cada jogada mede a tela
 * (checagens.ts) e só conta o problema que continua depois de 1,2 s.
 */
const JOGOS = Number(process.env.ROBUSTEZ_JOGOS ?? 1);
const SEMENTE = Number(process.env.ROBUSTEZ_SEMENTE ?? 20261209);
const LIMITE_PARTIDA_MS = Number(process.env.ROBUSTEZ_LIMITE_MS ?? 11 * 60_000);
const PARADA_MS = 60_000;
const PERFIS = ['toque', 'teclado', 'caotico'] as const;
type Perfil = (typeof PERFIS)[number];

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

interface Registro {
  projeto: string;
  perfil: Perfil;
  semente: number;
  regras: Record<string, unknown>;
  tema: string;
  visualizacao: string;
  terminou: boolean;
  duracaoMs: number;
  passos: number;
  recarregou: number;
  caiuDaRede: number;
  violacoes: (Violacao & { vezes: number; conhecido: string | null; primeiroPasso: number })[];
}

function sortearRegras(rand: () => number) {
  const um = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const variante = um(['paulista', 'mineiro'] as const);
  return {
    variante,
    pontuacao: um(['1-3-6-9-12', '2-4-8-10-12'] as const),
    maoDe10: rand() < 0.7,
    maoDe11: um(['off', 'onzeAOnze'] as const),
    familia: um(['off', 'aberta', 'fechada'] as const),
    maoLimpa: variante === 'mineiro' && rand() < 0.3,
    nivelBot: um(['facil', 'dificil'] as const),
    ritmo: 'rapido',
    tempoJogadaS: 15,
    sinais: rand() < 0.8,
    provocacoes: rand() < 0.8,
  };
}

/** Botões que o jogador "burro" pode tocar: os da mesa e os de um diálogo aberto, menos sair. */
function botoesTocaveis(page: Page): Locator {
  return page.locator('.tela-mesa button:visible:enabled, [role="dialog"] button:visible:enabled, [role="alertdialog"] button:visible:enabled');
}

for (const perfil of PERFIS)
  for (let jogo = 0; jogo < JOGOS; jogo++)
    test(`${perfil} · partida ${jogo + 1}`, async ({ page }, info) => {
      // Animação custa processador e cobre botões de passagem; só o caótico joga com ela ligada.
      if (perfil !== 'caotico') await page.emulateMedia({ reducedMotion: 'reduce' });
      const semente = (SEMENTE + hash(info.project.name) + hash(perfil) * 31 + jogo * 7919) >>> 0;
      const rand = mulberry32(semente);
      const um = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
      const regras = sortearRegras(rand);
      const tema = um(['claro', 'escuro']);
      const vw = page.viewportSize()?.width ?? 0;
      // A vista 3D sem GPU (navegador headless) desenha no processador: pesada, só com ROBUSTEZ_3D=1.
      const com3d = !!process.env.ROBUSTEZ_3D && vw >= 700;
      const visualizacao = um(com3d ? ['personagens', 'cadeiras', '3d'] : ['personagens', 'cadeiras']);
      const toque = !!info.project.use.hasTouch;
      const reg: Registro = { projeto: info.project.name, perfil, semente, regras, tema, visualizacao, terminou: false, duracaoMs: 0, passos: 0, recarregou: 0, caiuDaRede: 0, violacoes: [] };
      const vistas = new Map<string, Registro['violacoes'][number]>();
      let capturas = 0;
      const anotar = async (vs: Violacao[]) => {
        for (const v of vs) {
          const j = vistas.get(v.chave);
          if (j) j.vezes++;
          else {
            const nova = { ...v, vezes: 1, conhecido: conhecido(v.chave), primeiroPasso: reg.passos };
            vistas.set(v.chave, nova);
            // Captura da primeira vez que cada problema novo aparece.
            if (!nova.conhecido && ++capturas <= 6) {
              const arq = info.outputPath(`${v.tipo}-${vistas.size}.png`);
              await page.screenshot({ path: arq }).catch(() => {});
              await info.attach(`${v.chave}`, { path: arq, contentType: 'image/png' }).catch(() => {});
            }
          }
        }
      };

      // ---------- erros de console, de página e de rede ----------
      let semRedeAte = 0;
      const desculpavel = () => Date.now() < semRedeAte + 8_000 || reg.recarregou > 0 && Date.now() < ultimaRecarga + 4_000;
      let ultimaRecarga = 0;
      page.on('console', (m) => {
        if (m.type() !== 'error' || desculpavel()) return;
        const t = m.text();
        // O Vite de desenvolvimento e o WebSocket reclamam ao cair a rede de propósito.
        if (/WebSocket|ERR_INTERNET_DISCONNECTED|net::ERR_/.test(t) && desculpavel()) return;
        void anotar([{ tipo: 'erro-console', chave: `erro-console:${t.slice(0, 80)}`, detalhe: t.slice(0, 300) }]);
      });
      page.on('pageerror', (e) => void anotar([{ tipo: 'erro-pagina', chave: `erro-pagina:${e.message.slice(0, 80)}`, detalhe: (e.stack ?? e.message).slice(0, 500) }]));
      page.on('response', (r) => {
        if (r.status() >= 500) void anotar([{ tipo: 'erro-rede', chave: `erro-rede:${r.status()} ${new URL(r.url()).pathname}`, detalhe: `${r.status()} ${r.url()}` }]);
      });

      await page.addInitScript(
        ({ regras, tema, visualizacao }) => {
          // Também roda em about:blank e na página de erro da rede (sem localStorage): não pode quebrar.
          if (!location.protocol.startsWith('http')) return;
          localStorage.setItem('truco:regras', JSON.stringify(regras));
          localStorage.setItem('truco:tema', tema);
          localStorage.setItem('truco:visualizacao-mesa', visualizacao);
          localStorage.setItem('truco:vista3d', visualizacao === '3d' ? '1' : '0');
          localStorage.setItem('truco:tutorial', 'pulado');
        },
        { regras, tema, visualizacao },
      );

      const entrar = async () => {
        await page.goto('/');
        await page.getByLabel('Apelido').fill(`Robô ${perfil}`);
        await page.getByRole('button', { name: 'Jogar agora', exact: true }).click();
        await expect(page.locator('.tela-mesa')).toBeVisible({ timeout: 20_000 });
      };
      await entrar();

      const fim = page.getByTestId('fim-partida');
      const inicio = Date.now();
      let assinatura = '';
      let mudouEm = Date.now();

      // ---------- um passo de cada perfil ----------
      const tocarAEsmo = async () => {
        // Metade das vezes mira a mão e as ações (senão o "burro" passa a partida nos ícones do menu).
        const jogo = page.locator('[data-testid="minha-mao"] button:visible:enabled, .rodape-mesa button:visible:enabled, [role="dialog"] button:visible:enabled');
        const botoes = rand() < 0.5 && (await jogo.count()) > 0 ? jogo : botoesTocaveis(page);
        const n = await botoes.count();
        if (n === 0) return;
        const b = botoes.nth(Math.floor(rand() * n));
        const rotulo = ((await b.getAttribute('aria-label').catch(() => null)) ?? (await b.textContent().catch(() => '')) ?? '').trim();
        // Sair fica só para o caótico, que sabe voltar.
        if (/^Sair/.test(rotulo) && perfil !== 'caotico') return;
        if (toque) await b.tap({ timeout: 1_500 }).catch(() => {});
        else await b.click({ timeout: 1_500 }).catch(() => {});
      };
      const passoTeclado = async () => {
        const tabs = 1 + Math.floor(rand() * 8);
        const tras = rand() < 0.2;
        for (let i = 0; i < tabs; i++) await page.keyboard.press(tras ? 'Shift+Tab' : 'Tab');
        const tecla = rand() < 0.08 ? 'Escape' : rand() < 0.5 ? 'Enter' : 'Space';
        const ativo = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '');
        if (/^Sair/.test(ativo.trim()) && tecla !== 'Escape') return;
        await page.keyboard.press(tecla);
        // Depois de agir, o foco não pode ter caído no body.
        await page.waitForTimeout(400);
        const noBody = await page.evaluate(() => document.activeElement === document.body || document.activeElement === null);
        if (noBody) {
          await page.waitForTimeout(800);
          if (await page.evaluate(() => document.activeElement === document.body || document.activeElement === null))
            await anotar([{ tipo: 'foco-perdido', chave: `foco-perdido:${tecla}`, detalhe: `o foco caiu no body depois de ${tecla} (antes: "${ativo.trim().slice(0, 40)}")` }]);
        }
      };
      const passoCaotico = async () => {
        const x = rand();
        if (x < 0.06) {
          reg.recarregou++;
          ultimaRecarga = Date.now();
          await page.reload();
          await page.locator('.tela-mesa, .lobby').first().waitFor({ timeout: 20_000 }).catch(() => {});
        } else if (x < 0.1) {
          reg.caiuDaRede++;
          semRedeAte = Date.now() + 4_000;
          await page.context().setOffline(true);
          await page.waitForTimeout(1_000 + rand() * 3_000);
          await page.context().setOffline(false);
        } else if (x < 0.16) {
          await page.getByRole('button', { name: 'Visual da mesa' }).click({ timeout: 1_500 }).catch(() => {});
          await page.getByRole('button', { name: um(['Personagens', 'Cadeiras (vista de cima)', ...(com3d ? ['3D'] : [])]), exact: true }).click({ timeout: 1_500 }).catch(() => {});
        } else if (x < 0.19) {
          await page.getByRole('button', { name: /Como jogar|Manual/ }).first().click({ timeout: 1_500 }).catch(() => {});
          await page.waitForTimeout(500);
          await page.keyboard.press('Escape');
        } else if (x < 0.22) {
          await page.getByRole('button', { name: um(['Sinais', 'Falas', 'Chat']), exact: true }).click({ timeout: 1_500 }).catch(() => {});
        } else if (x < 0.24) {
          await page.goBack().catch(() => {});
          await page.waitForTimeout(500);
          await page.goForward().catch(() => {});
        } else await tocarAEsmo();
        // Saiu da mesa (Sair, voltar no histórico): entra de novo e segue.
        if (!(await page.locator('.tela-mesa').isVisible().catch(() => false)) && !(await fim.isVisible().catch(() => false))) {
          await page.waitForTimeout(1_500);
          if (!(await page.locator('.tela-mesa').isVisible().catch(() => false))) await entrar().catch(() => {});
        }
      };

      // ---------- a partida ----------
      while (!(await fim.isVisible().catch(() => false))) {
        if (Date.now() - inicio > LIMITE_PARTIDA_MS) {
          await anotar([{ tipo: 'partida-sem-fim', chave: 'partida-sem-fim', detalhe: `sem fim de partida em ${LIMITE_PARTIDA_MS / 60_000} min` }]);
          break;
        }
        reg.passos++;
        if (perfil === 'toque') await tocarAEsmo();
        else if (perfil === 'teclado') await passoTeclado();
        else await passoCaotico();
        await page.waitForTimeout(150 + rand() * 350);

        // Mede, espera e mede de novo: só fica o que continuou.
        // Já visto: só soma a contagem. Novo: mede de novo (1,2 s; 4 s se o que cobre é passageiro).
        const agora = await medirTela(page).catch(() => [] as Violacao[]);
        for (const v of agora) if (vistas.has(v.chave)) vistas.get(v.chave)!.vezes++;
        const novos = agora.filter((v) => !vistas.has(v.chave));
        if (novos.length) {
          await page.waitForTimeout(1_200);
          let depois = await medirTela(page).catch(() => [] as Violacao[]);
          let chaves = new Set(novos.map((v) => v.chave));
          let fica = depois.filter((v) => chaves.has(v.chave));
          if (fica.some((v) => v.passageiro)) {
            await page.waitForTimeout(3_000);
            depois = await medirTela(page).catch(() => [] as Violacao[]);
            chaves = new Set(fica.filter((v) => v.passageiro).map((v) => v.chave));
            fica = [...fica.filter((v) => !v.passageiro), ...depois.filter((v) => chaves.has(v.chave))];
          }
          await anotar(fica);
        }

        // Mesa parada: nada muda há um minuto (sem pausa e sem fim).
        const a = await assinaturaDoJogo(page).catch(() => assinatura);
        if (a !== assinatura) {
          assinatura = a;
          mudouEm = Date.now();
        } else if (Date.now() - mudouEm > PARADA_MS) {
          const pausada = await page.getByText(/pausad/i).first().isVisible().catch(() => false);
          if (!pausada) await anotar([{ tipo: 'mesa-parada', chave: 'mesa-parada', detalhe: `nada mudou em ${PARADA_MS / 1000} s (passo ${reg.passos})` }]);
          mudouEm = Date.now();
        }
      }
      reg.terminou = await fim.isVisible().catch(() => false);
      reg.duracaoMs = Date.now() - inicio;
      // A tela de fim também passa pelas checagens.
      if (reg.terminou) await anotar(await medirTela(page).catch(() => []));
      reg.violacoes = [...vistas.values()];

      const pasta = join(info.project.outputDir, 'robustez');
      mkdirSync(pasta, { recursive: true });
      writeFileSync(join(pasta, `${info.project.name}-${perfil}-${jogo + 1}.json`), JSON.stringify(reg, null, 2));
      await info.attach('robustez.json', { body: JSON.stringify(reg), contentType: 'application/json' });

      const novas = reg.violacoes.filter((v) => !v.conhecido);
      expect(
        novas.map((v) => `${v.tipo}: ${v.detalhe} (${v.vezes}×, desde o passo ${v.primeiroPasso})`),
        `semente ${semente}, regras ${JSON.stringify(regras)}, tema ${tema}, visual ${visualizacao}`,
      ).toEqual([]);
      expect(reg.terminou, 'a partida chegou ao fim').toBe(true);
    });
