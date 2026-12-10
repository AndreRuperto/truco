import { defineConfig, devices } from '@playwright/test';

// Portas próprias: o dev usa 2567/5173 e o @colyseus/testing dos testes do server usa 2568.
const PORTA_SERVIDOR = 2570;
const PORTA_WEB = 5180;

export default defineConfig({
  testDir: './e2e',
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
    storageState: {
      cookies: [],
      origins: [`http://127.0.0.1:${PORTA_WEB}`, `http://127.0.0.1:${PORTA_SERVIDOR}`].map((origin) => ({ origin, localStorage: [{ name: 'truco:tutorial', value: 'pulado' }] })),
    },
  },
  // Largura de celular: é o layout principal.
  projects: [{ name: 'celular', use: { ...devices['Pixel 7'] } }],
  // O `env` de cada webServer é somado ao process.env (PATH etc. continuam valendo) — conferido
  // no WebServerPlugin do playwright 1.63: `{ ...DEFAULT_ENVIRONMENT_VARIABLES, ...process.env, ...env }`.
  webServer: [
    {
      name: 'server',
      command: 'pnpm --filter @truco/server start',
      port: PORTA_SERVIDOR,
      env: {
        PORT: String(PORTA_SERVIDOR),
        TRUCO_TEMPOS: 'rapido',
        // Banco descartável (PGlite em memória, mesmo se a máquina tiver DATABASE_URL) e caixa
        // de saída de teste (GET /api/teste/emails); os links apontam para o Vite do E2E.
        DATABASE_URL: '',
        TRUCO_PGLITE: 'memoria',
        TRUCO_EMAIL_TESTE: '1',
        // IPs dos clientes simulados chegam pelo proxy do Vite. Só no servidor descartável
        // do E2E; os limites de produção permanecem iguais.
        TRUCO_TRUST_PROXY: '1',
        // O E2E cria dezenas de mesas do mesmo IP; o limite de 20 em 10 min é testado em
        // apps/server/test/mesaroom-auth.test.ts. Ignorado em produção (limiteMesasDoAmbiente).
        TRUCO_LIMITE_MESAS: '10000',
        // Cadeira de quem caiu guardada por 30 s (e não 300) para testar a vencida (reconexao.spec.ts).
        // Maior que os 24 s do teste "fora por mais que o prazo". Ignorado em produção.
        TRUCO_RECONEXAO_S: '30',
        // Admins só para o E2E (contas de teste da caixa de saída): telas (responsividade.spec.ts) e o
        // baralho equipado no fundo (fundo-baralho.spec.ts) e "Seu visual" no perfil (perfil-visual.spec.ts);
        // admin tem todos os itens, sem comprar. admin.loja dá Fichas por ajuste (loja.spec.ts).
        ADMIN_EMAILS: 'admin.loja@teste.dev,admin.qa@teste.dev,admin.baralho@teste.dev,admin.perfil.claro@teste.dev,admin.perfil.escuro@teste.dev,admin.responsivo@teste.dev',
        TRUCO_URL_PUBLICA: `http://127.0.0.1:${PORTA_WEB}`,
      },
      stdout: 'pipe',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: 'web',
      command: `pnpm exec vite --port ${PORTA_WEB} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${PORTA_WEB}`,
      // /api pelo proxy do Vite: o cookie de sessão fica em 127.0.0.1 e vai junto no WebSocket (mesmo host).
      env: { VITE_SERVIDOR: `ws://127.0.0.1:${PORTA_SERVIDOR}`, TRUCO_PROXY_API: `http://127.0.0.1:${PORTA_SERVIDOR}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
