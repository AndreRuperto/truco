# Próximos passos — Truco

## 27/12/2026: pendências da revisão de código de 18/12

Conferidas lendo a branch principal em 27/12, sem rodar testes. As de impacto baixo não entram aqui.

- [ ] Log de erro descarta a causa embrulhada pelo Drizzle (`apps/server/src/log.ts:15`). A serialização de Error não inclui cause. Esforço pequeno.

## 2026-12-09 · master · banca 7,28 (PRs #7, #8, #10)

Banca `app-full-stack-node` (régua 2.1.5), resumo em `C:/projetos/_auditoria-profissional/banca/2026-12-09-truco.md`.
Recomendações r193 a r212 no `banca/dados.json` da auditoria, todas ajustáveis agora.
- [x] P1: guia "Ordem" cobria o placar a 1280×800 (`mesa-mobile.css` anulava o `max-width: 900px`).
- [x] P1: foco caía no body ao entrar e sair da mesa e quando somem os botões (`logica/foco.ts`, `h1` da mesa).
- [x] P2: diálogo de saída com `aria-modal`, foco inicial, Tab preso, Esc e foco de volta.
- [x] PR #7 mergeado e no ar (`/saude` com `versao 5e6d060`).
- [x] P1 (r197), branch `refactor/css-camadas`: camadas `tokens < app < utilitarios`, zero `!important`, variáveis do
  `:root` só em `tokens.css`, sem `--ui-*`/`--pol-*`, 20 regras mortas e 45 declarações sempre sobrescritas removidas.
  CSS de 191,18 para 187,58 kB (gzip 37,38 → 36,67). Prova: `scripts/estilos-computados.mjs`, 144 casos, 0 diferenças
  fora dos nomes das variáveis.
- [x] PRs #8 e #10 mergeados e no ar (`/saude` com `versao 7130e92`, CSS inicial `index-DbXDGrRk.css` de 161.768 bytes);
  r197 marcada como feita na auditoria (commit ece00dc), com o reteste.
- [x] PR #9 (sobre o #8): as 107 cores literais viram tokens de material em `tokens.css`; fora dele, nenhum hex.
- [x] Branch `refactor/css-telas-sob-demanda` (sobre o #9): loja, perfil, histórico, admin e ranking com
  `React.lazy`, CSS delas em `src/telas/tela-*.css`. CSS inicial 191,8 → 161,8 kB (gzip 37,6 → 32,5), JS
  inicial 441,7 → 403,4 kB. Harness com `CONTA=admin.qa@teste.dev` (servidor `truco-server-qa` no launch.json).
- [x] O #9 foi mergeado na branch do #8 e não chegou ao master; o commit dele (50dc14a) entrou pelo #10.
- [ ] Conferir o CI do master no merge do #10 (run 48438197253). O do #8 deve reprovar em `dois-humanos`:
  a correção do seletor (`exact: true`) só entrou com o #10.
- [ ] Bug antigo, achado na separação: o admin foi feito para 1040 px (duas colunas no computador), mas
  `.tela-conta { max-width: 680px }` sempre vencia. A regra morta saiu; decidir se o admin deve ficar largo.
- [ ] Para refactor de CSS: `node apps/web/scripts/estilos-computados.mjs` (sem conta) e, com o servidor
  `truco-server-qa` do `C:/projetos/.claude/launch.json`, `CONTA=admin.qa@teste.dev` (perfil, histórico, admin, loja).
  Não rodar `vite build` enquanto fotografa: o servidor serve o `dist` do disco.
- [ ] Fundir as folhas de ajuste (`refinamento-visual`, `polimento-v2`) nos componentes (mais de 1 dia;
  cada regra muda a ordem da cascata, conferir com `estilos-computados.mjs`).
- [ ] P2: prazo de 20 s com cerca de 14 Tabs até a mão; chips "Sua vez" sob a vaza; alvos "provocar" de 16 px.
- [ ] P2 back-end e segurança: CORS `*` com credentials; e-mail no log sem `RESEND_API_KEY`; retenção de dados;
  teste de ponta a ponta do isolamento das cartas; falha silenciosa no `registroMesa`; `SECURITY.md` com `pnpm dev`.
- [ ] P3: título da aba por tela, proposta do site sem depender do tour, `Mesa.ts` grande, actions do CI por SHA.

## 2026-12-06 · master · Vite 6 (PR #2 do Dependabot, merge cf1d2da)

- [x] Vite 6.4.5 no web, com `vitest.config.ts` separado (o Vitest 2 ainda usa o Vite 5) e aliases em `vite-resolve.ts`.
- [x] CI verde nos 4 jobs depois das correções dos testes instáveis (ver item de 02/12 abaixo).
- [ ] Conferir em `https://truco.up.railway.app/saude` que `versao` virou `cf1d2da` (ou mais novo) e jogar uma partida no ar.

## 2026-12-02 · branch `feat/sem-loja-paga` · loja só com Fichas (parecer D2)

- [x] Tirada a compra com dinheiro: InfinitePay, pacotes de Pila, pedidos, webhook, retorno, tela de obrigado e aba de pedidos do admin.
  O código antigo continua no histórico (e no repositório `truco-privado`).
- [x] Itens que custavam Pila agora custam Fichas x20 (ex.: Corda 80 Pila → 1.600 Fichas). Pila sumiu da loja, do cabeçalho e da API (`/api/loja/eu`).
- [x] Banco intocado: coluna `carteiras.pila`, tabela `pedidos` e lançamentos antigos ficam como histórico (nenhuma migração).
- [x] Vocabulário: "apostáveis" virou "usadas nas mesas"; textos do jogo trocaram "sobe a aposta" por "a mão vale ainda mais". Termos e Privacidade sem Pila nem InfinitePay.
- [x] Testes: servidor 495, web 623, e2e `loja.spec.ts` e `cabecalho-saldo.spec.ts` (4) passando localmente.
- [x] **Termos e Privacidade** (20/12, no PR da branch `fix/privacidade-e-termos`; o merge é a aprovação do texto): preencher `RESPONSAVEL` (nome) e `VIGENCIA` em `apps/web/src/logica/legal.ts` (dados do André).
- [ ] No Railway, apagar as variáveis `LOJA_PAGAMENTO` e `INFINITEPAY_*` se existirem (não fazem mais nada).
- [ ] Quem tinha saldo de Pila (só ajustes de teste, a compra fechou em 25/11) não tem onde gastar: converter à mão por ajuste de admin, se aparecer alguém.
- [x] Testes Playwright instáveis no CI corrigidos (06/12, PR #2): retries=1 só no CI; cliques com folga de 3 s no CI (anúncio, floreios); floreios recomeça a partida se ela acabar antes da vez de embaralhar; tutorial aceita o treinador que reabre sozinho no passo seguinte.
- [ ] Arquivar `truco-privado` e `voa-ai-privado` depois da confirmação do André.

## 2026-11-26 · branch `claude/mesa-3d-enquadramento` · vista 3D (PR)

- [x] Estudo das cenas 3D do Júri, Conversa de Boteco e Vasco 3D; prancha-guia "Cena 3D" (https://claude.ai/artifact/3fYPVwgGuiVArScxn9LmF6, cópia em `C:\projetos\pranchas`).
- [x] Rota A: mesa centrada na caixa do celular, qualidade adaptativa, 30 FPS com a mesa parada, contexto perdido volta ao 2D, balões laterais no quadro.
- [ ] Medir a vista 3D num celular real (FPS e nível em que fica).
- [ ] Talvez: rota C (câmera chega em quem gritou "Truco!" e volta), esboço em `docs/qa-frontend/capturas/mesa-3d-enquadramento/esbocos-390x844.jpg`.
- Decisão: manter os bonecos atuais (arredondar custou até 27% de FPS e quase não aparece).


## 2026-11-13 · branch `claude/provocacoes` · provocações prontas (PR); avatares e admin em produção (#32)

Fases 0–6 em produção (último merge: #31, 6f2ee1e, e-mail de contato nas páginas legais). Fase 7 **não** começou (André disse "ainda não").

Pedidos do André em aberto, nesta ordem:
- [x] Grade de avatares do Perfil ocupando a largura (5 por fileira no celular, 10 com espaço; o painel do início fica em 5).
- [x] Admin tem todos os itens da loja: inventário com todos os pagos e equipa qualquer um, sem comprar nem mexer no saldo.
- [x] **Provocações com a moldura** (branch `claude/provocacoes`, design em `docs/plans/2026-11-13-provocacoes-design.md`):
  regra "Provocações" (padrão ligada, nunca na ranqueada), botão no nome de outro jogador, 5 efeitos, limites no servidor.
  Fora desta versão: botão na sala de espera e selo na vista 3D; leitor de tela real NAO_EXECUTADO.
- [ ] Modo futuro com "especiais que atrapalham o jogo" (ideia do André): precisa de regras no motor; não começado.


## 2026-11-13 · Fase 6 em produção (PR #29, merge 197f93e)

Fases 0 a 6 em produção. Deploy conferido nos dois domínios: `/saude` com `versao` 197f93e e banco ok,
migração 0009 aplicada (`/api/perfil/1` 200), `DELETE /api/eu` 401 sem login, Privacidade/Termos no bundle, 5 cabeçalhos.
**Achado no deploy:** `/assets` saía com 7 dias, sem `immutable`, porque em produção a pasta do build termina em `/`.
Corrigido no PR #30 (merge f98cca6) e conferido em produção: `public, max-age=31536000, immutable` nos dois domínios.
Contato das páginas legais: andrerupertodev@gmail.com (pedido do André); falta o nome do responsável e a vigência.
Próximo: Fase 7 (beta com gente de verdade). Fase 6 (acessibilidade, carga e páginas legais):
- [x] F6.1 E2E de teclado (`e2e/teclado.spec.ts`) e de contraste/nomes (`e2e/contraste.spec.ts`) nos dois temas; 4 anéis de foco
  e 3 contrastes corrigidos; balão do assento sem região viva. Relatório: `docs/qa-frontend/acessibilidade-2026-11.md`.
- [x] F6.2 orçamento do bundle com teste (JS inicial 129,2 kB, CSS 33,6 kB gzip); `/assets` immutable por um ano.
- [x] F6.3 manifesto conferido; cabeçalho e mesa com áreas seguras.
- [x] F6.4 `#/privacidade` e `#/termos` em **rascunho** (`apps/web/src/logica/legal.ts`), links no início, entrar e loja;
  `DELETE /api/eu` anonimiza a conta (migração **0009** `removido_em`).
- [x] F6.5 "Denunciar" na mesa → aba Auditoria do admin.
- [x] Gate local: 1208 testes unitários; E2E 104 ok, 0 falhas.

PARAR (precisam do André):
- [x] (20/12, mesmo PR) Aprovar o texto de Privacidade e Termos (D8); preencher `RESPONSAVEL.nome` e `VIGENCIA` (o e-mail já está) e trocar `RASCUNHO_LEGAL` para false.
  Idade mínima (13 anos; Pila só 18+) foi proposta minha: decidir.
- [ ] Leitor de tela real (TalkBack/VoiceOver) e zoom 200%: NAO_EXECUTADO.

## 2026-11-13 · Fase 5 em produção (PR #28, merge bbd5d56)

Fases 0 a 5 estão em produção. Deploy conferido nos dois domínios: `/saude` com `versao` bbd5d56 e banco ok,
5 cabeçalhos de segurança, `sw.js` com cache `truco-assets-fab6e922`, `POST /api/erro-cliente` 204, APIs com banco 200.
Próximo: Fase 6 do plano. Fase 5 (operação):
- [x] F5.1 cache do service worker com nome por build · [x] F5.2 reconexão: cadeira vencida, recarga no prazo, aviso honesto
- [x] F5.3 log em JSON sem dado sensível; erros do navegador em `POST /api/erro-cliente`
- [x] F5.4 `/saude` com versão, salas, jogadores e banco (503 se o banco cair); saúde no resumo do admin; guia de logs
- [x] F5.5 guia de backup e restauração (`docs/operacao/backup.md`)
- [x] F5.6 `pnpm audit --prod --audit-level high` no job de qualidade do CI. Actions sem minutos: o gate desta fase foi **local**
  (o `docs/release/checklist-mvp.md` só existe na branch `claude/mvp-f0-checklist`, ainda sem PR).
- [x] F5.7 só patches: @colyseus/core 0.18.28, ws-transport 0.18.5, @colyseus/sdk 0.18.10, pglite 0.5.16, google-auth-library 11.3.4, user-event 14.6.10. Audit: nenhuma vulnerabilidade.
- [x] Gate local: 1183 testes unitários; E2E 95 ok, 1 visual intermitente (320x568, passou 9/9 sozinho).

PARAR (precisam do André):
- [ ] Teste real de restauração do banco (`docs/operacao/backup.md` seção 5): NAO_EXECUTADO.
- [ ] Ligar backups diários/semanais e, se houver, PITR no painel do Railway; Healthcheck Path `/saude` nos dois serviços.
- [ ] Lacuna conhecida: o token de reconexão fica no sessionStorage; reabrir o PWA instalado não devolve a cadeira.


## 2026-11-13 · branch `claude/mvp-f4-competitivo` · Fase 4 pronta para o gate

Fases 0 a 3 estão em produção. Fase 4 (competitivo, integridade e segurança) com F4.1 a F4.9 feitos e testados:
- [x] F4.1 Elo congelado no mesmo grupo em 24 h (0006) · [x] F4.2 e-mail canônico (0007) · [x] F4.3 integridade
- [x] F4.4 avatar fora do estado (240 kB → < 8 kB) · [x] F4.5 limites por IP · [x] F4.6 auditoria (0008)
- [x] F4.7 admin da loja na interface · [x] F4.8 estorno de Pila · [x] F4.9 histórico com a marca
- [x] Migrações 0006–0008 testadas sobre um banco com dados · [x] relatório de segurança: SEC-03 e SEC-09 corrigidos
- [ ] Gate completo (E2E) e PR; merge só com o "pode" (aplica 3 migrações em produção).

Numeração das migrações diferente do plano: 0006 Elo congelado, 0007 e-mail canônico, 0008 auditoria.

## 2026-11-13 · branch `claude/mvp-f3-animacoes` · Fase 3 pronta para revisão

Fases 0, 1 e 2 estão em produção. A Fase 3 (animações e sensação de jogo) está com o gate local verde e um PR aberto esperando o "pode" (o merge dispara o deploy). Detalhes e números: `docs/qa-frontend/animacoes-2026-11.md`.

Pendências registradas:
- [ ] Desempenho 2D com a CPU 4x mais lenta: de 3 a 5 quadros acima de 100 ms por mão (meta: nenhum). Falta um perfil de CPU com atribuição das tarefas longas.
- [ ] Desempenho 3D: 12,3 FPS no headless com WebGL em software (meta: 30). Medir em aparelho real (Fase 7). 2026-11-26 (`claude/mesa-3d-enquadramento`): qualidade adaptativa (alta/média/baixa, `?qualidade=`) e laço a 30 FPS com a mesa parada; headless 390×844 de 16,8 para 26,6 FPS em "baixa" (docs/qa-frontend/mesa-3d-enquadramento-2026-11.md). Falta o aparelho real.
- [ ] QA independente da Fase 3 (não feito).
- [ ] Pendências da Fase 2: dica sobre o centro em 320/360×640 (P3), painel "Ordem" sobre o placar no desktop (P2), balões 3D laterais fora do quadro (P2).
- [ ] PR da branch `claude/mvp-f0-checklist`.

Próximo: Fase 4 (competitivo, integridade e segurança restante), branch `claude/mvp-f4-competitivo`.

## 2026-11-16 · branch `claude/mvp-f2-visual` · Fase 2 pronta para revisão

Fases 0 e 1 estão em produção. Fase 2 (acabamento visual e temas) concluída, com o gate local verde e um PR aberto esperando o "pode" do André (o merge dispara o deploy). Critérios, resultado do QA independente e resposta a cada achado: `docs/qa-frontend/qa-fase2-2026-11.md`.

Pendências registradas (não bloqueiam a fase):
- [ ] P3: em 320×568 e 360×640, a dica de 3 linhas cobre o centro da mesa. Precisa redesenho (por exemplo, recolher quando houver carta na mesa). O teste está como `test.fail`.
- [ ] P2: no desktop, o painel "Ordem" aberto cobre "Nós" e o placar (A3, anterior à branch).
- [x] P2: na vista 3D, os balões das cadeiras laterais saem do quadro (A5). Empurrados para dentro da caixa em `claude/mesa-3d-enquadramento` (2026-11-26).
- [ ] P3: no desktop, a dica cobre o nome de cima; em 320×568, o botão "Ordem" encosta na etiqueta de cima (A4, A10).
- [ ] Reteste pelo QA independente depois das correções (não foi feito).
- [ ] PR da branch `claude/mvp-f0-checklist` (checklist da F0).

Próximo: Fase 3 (animações e sensação de jogo), na branch `claude/mvp-f3-animacoes`, depois do merge da F2.

---

Atualizado em 2026-11-10.

## Branches e PRs em aberto

| Branch | PR | O que é | Estado |
|---|---|---|---|
| `claude/ciclo1-fechamento` | #18 | Fecha o Ciclo 1 (paisagem/zoom sem rolagem horizontal; foco visível no "Truco!" e nas cartas) | verificação local verde; aguardando merge |
| `claude/ciclo4-reconexao` | #19 | Ciclo 4: prazo para quem cai, mesa visível na queda, aviso na volta, sala encerrada, aba aberta no deploy | verificação local verde (40 E2E); aguardando merge |
| `claude/seguranca` | (abrir) | Auditoria de segurança e correções | ver `docs/seguranca/auditoria-2026-11-10/relatorio.md` |

O CI do GitHub Actions está sem minutos até virar o ciclo de cobrança: o gate é a verificação local (`pnpm -r typecheck`, `pnpm -r test`, `pnpm --filter @truco/web build`, `pnpm test:e2e`).

## O que foi feito nesta sessão

- **Ciclo 1 (mesa responsiva):** concluído. Auditoria, P0/P1/P2 corrigidos, 2 rodadas de QA independente. O fechamento foi refeito depois da perda do HD externo.
- **Ciclo 4 (reconexão e PWA):** 5 passos no #19.
- **Segurança:** 6 achados confirmados e corrigidos (ban derruba WebSocket, link mágico fora do log, cabeçalhos com CSP, limite no login, Host escapado, `.env*`), 1 decisão pendente (conluio na ranqueada) e 2 potenciais de baixa severidade.

## Próximos passos (em ordem)

- [ ] Mergear #18, #19 e o PR de segurança (independentes; resolver conflito trivial no roadmap se aparecer).
- [ ] **Railway:** conferir `RESEND_API_KEY` (sem ela, o login por e-mail para de funcionar em produção depois do PR de segurança), `NODE_ENV=production` e `ADMIN_EMAILS`.
- [ ] Depois do deploy: testar o login com Google sob a nova CSP; `curl -I https://<site>/` para conferir os cabeçalhos.
- [ ] Decidir a regra contra conluio na ranqueada (proposta no relatório de segurança, SEC-03).
- [ ] Ciclo 4: teste em celular real (trocar de app na própria vez e ver se o socket cai).
- [ ] Ciclo 2 (temas, mesas e modos): pendências P2/P3 do Ciclo 1 (etiqueta de família, layout de paisagem, dica sobre o centro em 320 px, desktop 1440×900 rolando 35 px).
- [ ] Baixa prioridade: limpar o cache de `/assets` entre deploys; avatar repetido em cada estado; limites por IP em `/api/perfil/:id` e na criação de salas; trilha de auditoria.

## Loja com duas moedas — branch `claude/loja`, 2026-11-11 (SUBSTITUÍDO em 2026-12-02: a compra com dinheiro saiu, ver o topo)

Design: `docs/plans/2026-11-11-loja-duas-moedas-design.md` · Plano: `docs/plans/2026-11-11-loja-duas-moedas.md` · Base legal: `docs/legal/modo-apostado-2026-11.md`.
A branch sai de `claude/seguranca` (inclui os commits de segurança ainda sem merge).

**Feito (tarefas 1–14 do plano):**
- **Fichas** (ganhas: 1.000 no cadastro, +100 por dia, resgate para 500 abaixo de 100; apostadas como cacife) e **Pila** (só comprado pela InfinitePay; só para itens). Não existe conversão entre elas: todo saldo passa por `movimentar` com extrato (`lancamentos`) e `CHECK >= 0`.
- Cacife: casual/privada (dono escolhe 0/50/100/250/500/1000; exige conta e saldo; os humanos sentam como adversários) e ranqueada (pela patente mais alta). O efetivo é o menor saldo, debitado no início; o pote vai para quem ficou na dupla vencedora; abandono perde; desligamento e órfã devolvem; anti-fazenda depois de 5 ranqueadas iguais em 24 h.
- Loja `#/loja` (verso, roupa, moldura, avatar, tampo, pacotes de Pila), retorno `#/loja/obrigado`, saldo no cabeçalho, verso de quem dá as cartas, roupa e moldura na mesa.
- InfinitePay: `LOJA_PAGAMENTO=on` + `INFINITEPAY_HANDLE` (+ `INFINITEPAY_API_KEY` opcional). Webhook e retorno só apontam o pedido; quem confirma é o `payment_check`. **Desligado por padrão.**
- Verificação local em 2026-11-11: `pnpm -r typecheck` ok; `pnpm -r test` ok (servidor 406, web 404, engine 233); `pnpm --filter @truco/web build` ok; `pnpm test:e2e` 37 passaram e 9 pulados (os de auditoria, que só rodam com variável própria). `e2e/loja.spec.ts` cobre checkout simulado, compra e equipamento, mesa com cacife e a loja sem rolagem horizontal de 320×568 a 1280×800.

**Pendente:**
- [ ] Revisar e abrir o PR de `claude/loja` (depois do merge do PR de segurança, ou junto com ele).
- [ ] **Antes de `LOJA_PAGAMENTO=on`:** advogado (modelo, Fichas na ranqueada, termos da loja em `TermosLoja`, ECA Digital e caixas para menores), confirmação **por escrito** da InfinitePay sobre vender moeda virtual de jogo, contador (nota e tributos), teste real com R$ 4,90 e estorno.
- [ ] Painel de admin: aba de pedidos e ajuste de saldo na interface (hoje só pela API: `GET /api/admin/pedidos`, `POST /api/admin/usuarios/:id/ajuste`).
- [ ] Vista 3D: verso e roupa equipados ainda não aparecem no 3D (só no 2D personagens/cadeiras).
- [ ] Compra de Pila com dinheiro FECHADA (2026-11-25): para reabrir, `COMPRA_PILA_ABERTA = true` em `apps/server/src/loja/compraPila.ts` e em `apps/web/src/logica/rotas.ts`. Enquanto isso, itens de Pila só com Pila de ajuste do admin.
- [ ] Estorno vindo do webhook (`refunded`) ainda não desconta o Pila sozinho: hoje é pelo ajuste de admin.
- [ ] QA visual independente (outro agente ou pessoa) da loja e da mesa com cacife, como pede o `AGENTS.md`.

## Comandos úteis

```bash
pnpm install --frozen-lockfile
pnpm -r typecheck && pnpm -r test
pnpm --filter @truco/web build && pnpm test:e2e
TRUCO_AUDITORIA=1 pnpm --filter @truco/web exec playwright test e2e/auditoria-mesa.spec.ts
```
