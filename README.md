# Truco

Truco paulista e mineiro online, em tempo real: jogue contra bots, chame os amigos numa mesa privada ou entre na
ranqueada.

**No ar:** [truco.up.railway.app](https://truco.up.railway.app) (dá para jogar contra bots sem criar conta)

![Tela inicial do Truco: apelido, botão Jogar agora, ranqueada, tutorial e regras da mesa](docs/imagens/inicio.webp)

**Tecnologias:** TypeScript, React, Vite, Three.js, Node.js, Colyseus, Express, PostgreSQL (Drizzle), Vitest e Playwright.

## O que tem dentro

- **Servidor autoritativo** (Colyseus + Express 5): o servidor decide cada jogada e cada jogador recebe só a
  própria visão da mesa, então ninguém vê a carta do outro pelo protocolo (`packages/engine/src/visao.ts`).
- **Motor de regras isolado** (`packages/engine`): paulista e mineiro, família, cangada, mão de onze e mão de ferro,
  escada do truco; o mesmo código roda no servidor e nos testes. Embaralhamento com gerador criptográfico.
- **Contas** por link mágico (Resend) ou Google, sessões guardadas como hash, banimento que derruba a conexão em
  tempo real, ranking com Elo e proteção contra conluio.
- **Interface** React + TypeScript + Vite, PWA, vista 2D e 3D (Three.js), reconexão com prazo para quem cai.
- **Segurança**: CSP estrita, HSTS, limites por IP (IPv6 por /64); relatório em [docs/seguranca](docs/seguranca/).

## Como o código se divide

```mermaid
flowchart LR
  W[apps/web<br/>React, PWA, 2D e 3D] <-->|WebSocket| S[apps/server<br/>Colyseus e Express]
  S --> E[packages/engine<br/>regras e bots]
  S --> P[(PostgreSQL<br/>contas, ranking, loja)]
```

O motor não conhece rede nem tela: recebe a jogada e devolve o novo estado. O servidor é quem guarda a mesa e filtra o
que cada jogador pode ver.

## Rodar

Precisa do pnpm 9. Sem `DATABASE_URL`, o servidor usa um banco em memória, então não é preciso instalar o PostgreSQL.

```bash
pnpm install --frozen-lockfile
pnpm dev:server       # num terminal
pnpm dev:web          # em outro
```

As variáveis estão em `.env.example`, e o deploy no Railway, em [docs/deploy-railway.md](docs/deploy-railway.md).

## Testar

O CI roda mais de 1.400 testes unitários (motor, servidor e interface) e, no navegador, partidas inteiras, reconexão e
uso pelo teclado, com Playwright.

```bash
pnpm -r typecheck
pnpm -r test          # motor, servidor e web (Vitest)
pnpm test:e2e         # Playwright
```

## Segurança e uso

- Falhas de segurança: veja [SECURITY.md](SECURITY.md) (aviso privado, não abra issue pública).
- **Código aberto para leitura.** Todos os direitos reservados: não há licença de uso, cópia ou redistribuição.
