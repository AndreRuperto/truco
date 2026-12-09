import type { PlaywrightTestConfig } from '@playwright/test';

/**
 * Servidor de jogo e Vite descartáveis do E2E, nas portas pedidas. A config normal usa 2570/5180
 * e a de robustez outras, para as duas poderem rodar ao mesmo tempo.
 */
export function servidoresE2E(PORTA_SERVIDOR: number, PORTA_WEB: number, opcoes: { producao?: boolean } = {}): NonNullable<PlaywrightTestConfig['webServer']> {
  // Build de produção servido pelo `vite preview`: bem mais leve que o Vite de desenvolvimento
  // (que transforma módulo por módulo a cada carga) quando há muitas recargas e partidas longas.
  const web = opcoes.producao
    ? `pnpm exec vite build --logLevel warn && pnpm exec vite preview --port ${PORTA_WEB} --strictPort --host 127.0.0.1`
    : `pnpm exec vite --port ${PORTA_WEB} --strictPort --host 127.0.0.1`;
  // O `env` de cada webServer é somado ao process.env (PATH etc. continuam valendo) — conferido
  // no WebServerPlugin do playwright 1.63: `{ ...DEFAULT_ENVIRONMENT_VARIABLES, ...process.env, ...env }`.
  return [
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
        ADMIN_EMAILS: 'admin.loja@teste.dev,admin.qa@teste.dev,admin.baralho@teste.dev,admin.perfil.claro@teste.dev,admin.perfil.escuro@teste.dev',
        TRUCO_URL_PUBLICA: `http://127.0.0.1:${PORTA_WEB}`,
      },
      stdout: 'pipe',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: 'web',
      command: web,
      url: `http://127.0.0.1:${PORTA_WEB}`,
      // /api pelo proxy do Vite: o cookie de sessão fica em 127.0.0.1 e vai junto no WebSocket (mesmo host).
      env: { VITE_SERVIDOR: `ws://127.0.0.1:${PORTA_SERVIDOR}`, TRUCO_PROXY_API: `http://127.0.0.1:${PORTA_SERVIDOR}` },
      reuseExistingServer: false,
      timeout: opcoes.producao ? 180_000 : 60_000,
    },
  ];
}

/** Origens que já viram o tutorial (o tour do lobby escurece a tela e prenderia os testes). */
export function estadoSemTour(PORTA_SERVIDOR: number, PORTA_WEB: number) {
  return {
    cookies: [],
    origins: [`http://127.0.0.1:${PORTA_WEB}`, `http://127.0.0.1:${PORTA_SERVIDOR}`].map((origin) => ({ origin, localStorage: [{ name: 'truco:tutorial', value: 'pulado' }] })),
  };
}
