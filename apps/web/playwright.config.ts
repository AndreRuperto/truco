import { defineConfig, devices } from '@playwright/test';
import { estadoSemTour, servidoresE2E } from './e2e/servidores';

// Portas próprias: o dev usa 2567/5173 e o @colyseus/testing dos testes do server usa 2568.
const PORTA_SERVIDOR = 2570;
const PORTA_WEB = 5180;

export default defineConfig({
  testDir: './e2e',
  // A bateria de robustez tem config própria (playwright.robustez.config.ts): é longa demais para cada PR.
  testIgnore: ['robustez/**'],
  workers: 1,
  // No CI (2 núcleos, Vite de desenvolvimento) uma partida às vezes não chega ao ponto esperado no
  // prazo do teste: cada execução falha num teste diferente (tutorial, anúncio, teclado) e tudo passa
  // localmente. Uma nova tentativa só no CI; o que passa na segunda aparece como "flaky" no relatório.
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  timeout: 300_000,
  use: {
    baseURL: `http://127.0.0.1:${PORTA_WEB}`,
    trace: 'retain-on-failure',
    // 1ª visita já vista: o tour do lobby escurece a tela e prenderia os testes que não são dele.
    // Vale também para browser.newContext() (conferido no playwright 1.63); tour.spec.ts e
    // tutorial.spec.ts começam do zero com `storageState: SEM_VISITA`.
    // Também a origem do servidor, que serve o build de produção (deploy.spec.ts).
    storageState: estadoSemTour(PORTA_SERVIDOR, PORTA_WEB),
  },
  // Largura de celular: é o layout principal.
  projects: [{ name: 'celular', use: { ...devices['Pixel 7'] } }],
  webServer: servidoresE2E(PORTA_SERVIDOR, PORTA_WEB),
});
