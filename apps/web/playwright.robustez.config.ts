import { defineConfig, devices } from '@playwright/test';
import { estadoSemTour, servidoresE2E } from './e2e/servidores';

/**
 * Bateria de robustez no navegador: partidas inteiras em vários aparelhos, com jogadores de
 * perfis diferentes (toque aleatório, só teclado, caótico). Longa demais para cada PR: roda à mão
 * e toda semana no CI (.github/workflows/robustez.yml).
 *
 *   pnpm --filter @truco/web robustez                  # 1 partida por perfil e aparelho
 *   ROBUSTEZ_JOGOS=3 pnpm --filter @truco/web robustez # 3 partidas por perfil e aparelho
 *   ROBUSTEZ_SEMENTE=123 ... --project=celular-320     # reproduzir uma falha
 *
 * Relatório: test-results/robustez/*.json (um por partida) e o resumo no fim da execução.
 */
const PORTA_SERVIDOR = 2571;
const PORTA_WEB = 5181;

const celular = (largura: number, altura: number) => ({
  ...devices['Pixel 7'],
  viewport: { width: largura, height: altura },
  screen: { width: largura, height: altura },
});

export default defineConfig({
  testDir: './e2e/robustez',
  // Um navegador por vez no PC (cada partida já sobe Chromium, servidor de jogo e bots); o CI usa 2.
  workers: Number(process.env.ROBUSTEZ_WORKERS ?? 1),
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['./e2e/robustez/relatorio.ts']],
  // Uma partida rápida leva de 1 a 4 min; o caótico recarrega e cai da rede no meio.
  timeout: 15 * 60_000,
  use: {
    baseURL: `http://127.0.0.1:${PORTA_WEB}`,
    // O rastro grava cada uma das centenas de jogadas e pesava mais que a partida (o fechamento
    // estourava o tempo do teste). Ligue com ROBUSTEZ_TRACE=1 para reproduzir uma falha.
    trace: process.env.ROBUSTEZ_TRACE ? 'retain-on-failure' : 'off',
    screenshot: 'off',
    serviceWorkers: 'block',
    storageState: estadoSemTour(PORTA_SERVIDOR, PORTA_WEB),
  },
  // Os tamanhos do gate do AGENTS.md, mais paisagem, tablet e telas largas.
  projects: [
    { name: 'celular-320', use: celular(320, 568) },
    { name: 'celular-360', use: celular(360, 640) },
    { name: 'celular-360-alto', use: celular(360, 740) },
    { name: 'celular-390', use: celular(390, 844) },
    { name: 'celular-430', use: celular(430, 932) },
    { name: 'celular-deitado', use: celular(844, 390) },
    { name: 'tablet', use: { ...devices['iPad (gen 7)'], browserName: 'chromium', defaultBrowserType: 'chromium' } },
    { name: 'notebook-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: servidoresE2E(PORTA_SERVIDOR, PORTA_WEB, { producao: true }),
});
