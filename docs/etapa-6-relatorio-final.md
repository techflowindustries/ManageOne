# Etapa 6 — Relatório final (WhatsApp Cloud API, inbox, IA e automação comercial)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-whatsapp-attendance` (a partir de `feature/manage-one-business-management`; não de `main`)
- **Dependência:** Etapas 4 (PR #50) e 5 (PR #51) ainda abertas, sem merge; esta etapa não altera a `main`.
- **Escopo:** integração com a WhatsApp Cloud API (Meta), inbox multiempresa, resposta automática opcional com IA, automações comerciais, atendimento humano, criptografia de credenciais, webhook assinado, migration aditiva, testes e documentação.
- **Documentação técnica:** [`docs/ETAPA-6-WHATSAPP.md`](./ETAPA-6-WHATSAPP.md)
- **Auditoria inicial:** [`docs/etapa-6-auditoria-inicial.md`](./etapa-6-auditoria-inicial.md)

## 1. Diagnóstico inicial

A auditoria registrada em `etapa-6-auditoria-inicial.md` confirmou que a
plataforma já tinha sessão/permissões por módulo, auditoria append-only,
criptografia de tokens no padrão de `gmail-crypto.ts`, webhook assinado no
padrão do Mercado Pago, provider de IA com política/guarda/observabilidade,
rate limit atômico e componentes de UI com `useActionState`. Não existia
nenhuma integração com o WhatsApp: não havia conta, webhook, inbox, contato,
conversa, mensagem, automação comercial ou uso de IA no canal. As lacunas
W1–W12 e as decisões de permissão estão detalhadas na auditoria inicial.

## 2. Funcionalidades criadas

| Área | Entregue |
|---|---|
| Conta do WhatsApp | Uma conta por empresa com Phone Number ID único, Business Account ID e número exibido opcionais; access token cifrado com AES-256-GCM e AAD = Phone Number ID; verify token persistido apenas como HMAC-SHA256 com pepper derivado de `WHATSAPP_TOKEN_ENCRYPTION_KEY` (hashes legados SHA-256 aceitos na verificação e atualizados no primeiro GET válido); opções `aiAutoReply` e `active`. Configuração restrita a proprietário/administrador. |
| Webhook | `GET /api/webhooks/whatsapp` devolve `hub.challenge` somente quando o HMAC do verify token pertence a uma conta ativa (fail-closed 503 sem chave de ambiente; hash legado SHA-256 aceito e atualizado). `POST` exige `x-hub-signature-256` (HMAC-SHA256 do corpo bruto, comparação em tempo constante); sem `WHATSAPP_APP_SECRET` responde 503; interpreta mensagens de texto/botão/interação/legenda/mídia e status `delivered`/`read`/`failed`. |
| Inbox | Tela `/whatsapp` com conversas recentes, status, não lidas, responsável, histórico de mensagens e painel de conversa. |
| Envio manual | Resposta pelo sistema com validação de vínculo à empresa, conta ativa obrigatória e registro `OUTBOUND/EQUIPE/ENVIADA` com autor; sem conta ativa a tela informa indisponibilidade (nada é simulado). Funcionário só envia em conversa sem responsável ou atribuída a si; gestor pode enviar em qualquer conversa da empresa (mesma regra de posse de assumir/encerrar). |
| Atendimento humano | Assumir conversa (`EM_ATENDIMENTO`) pausa automações e IA; encerrar/reabrir e marcar como lida; funcionário só assume conversa sem responsável e só encerra a própria conversa, gestor pode assumir/encerrar qualquer conversa da empresa. Conversa encerrada reabre como `ABERTA` quando o contato envia nova mensagem. |
| Automação comercial | Automações por `PRIMEIRA_MENSAGEM` ou `PALAVRA_CHAVE`, com palavras-chave normalizadas sem acentos/maiúsculas, prioridade para palavra-chave e criação/pausa/reativação/remoção restritas a gestor. |
| IA no WhatsApp | Resposta automática opcional usando o provider existente, com `evaluateUserRequest` (injeção, execução arbitrária, cross-tenant, segredos e intenção financeira), `guardModelOutput`, `recordAiUsageLog` (endpoint `whatsapp-auto-reply`, sem o texto do cliente) e rate limit de 30 respostas por 5 minutos por empresa. Falha de política, guarda, limite ou provedor não envia resposta. |
| Status e falhas | Atualizações de status da Meta alteram mensagens `OUTBOUND` da mesma empresa; falha de envio grava `FALHA` com `errorCode` sanitizado, sem vazar o token. |
| Plataforma | Novo `ModuleKey.WHATSAPP` disponível na Equipe, navegação com ícone `MessageCircle`, rótulos/tons, bloqueio no `robots.ts` e três variáveis documentadas no `.env.example`. |

## 3. Permissões e segurança

- `companyId` e `userId` vêm sempre da sessão nas actions; no webhook a empresa é resolvida pelo `phoneNumberId` de uma conta **ativa** cadastrada, nunca por parâmetro do cliente.
- Configuração da conta e automações exigem `isManager` no servidor. Ações de atendimento revalidam a conversa dentro de `companyId` e a regra de responsável/gestor.
- Access token nunca é persistido em texto puro nem reexibido; trocar o Phone Number ID exige novo token porque o AAD do ciphertext muda. Verify token só existe como HMAC-SHA256 com pepper derivado do ambiente (a gravação falha fechada sem `WHATSAPP_TOKEN_ENCRYPTION_KEY`); contas antigas com SHA-256 sem pepper continuam verificando e têm o hash atualizado no primeiro GET válido.
- Webhook fail-closed: sem `WHATSAPP_APP_SECRET` o POST responde 503 e sem `WHATSAPP_TOKEN_ENCRYPTION_KEY` o GET responde 503; assinatura ausente/errada/corpo alterado → 401; payload acima de 1 MB → 413; JSON inválido → 400; JSON processado apenas após assinatura válida.
- Deduplicação por `(companyId, waMessageId)` tanto na checagem prévia quanto na unique do banco (P2002 tratado como duplicata em corrida).
- Validação Zod estrita de conta, mensagem (1–4096 caracteres), conversa, automação (nome 2–120, gatilho enum, até 20 palavras-chave) e ids.
- Auditoria registra ações, ids e códigos de erro; não registra texto de mensagens, respostas automáticas, access token nem verify token.
- Nenhuma migration, variável, credencial ou dado foi alterado em Production; nenhuma mensagem real foi enviada nos testes.

## 4. Arquivos criados

- `prisma/migrations/20261217180000_whatsapp_commercial/migration.sql`
- `src/lib/whatsapp/{config.ts,crypto.ts,webhook.ts,graph.ts,service.ts}`
- `src/lib/validation/whatsapp.ts`
- `src/app/api/webhooks/whatsapp/route.ts`
- `src/app/(app)/whatsapp/{actions.ts,page.tsx,whatsapp-forms.tsx}`
- `tests/whatsapp-core.test.ts`, `tests/whatsapp-service.test.ts`, `tests/whatsapp-routes-actions.test.ts`
- `docs/etapa-6-auditoria-inicial.md`, `docs/ETAPA-6-WHATSAPP.md`, `docs/etapa-6-relatorio-final.md`

## 5. Arquivos modificados

- `prisma/schema.prisma` (`ModuleKey.WHATSAPP`, 5 enums e 5 modelos novos; relações inversas em `User`, `Company`, `Customer` e `Membership`)
- `.env.example` (`WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY`, `WHATSAPP_GRAPH_VERSION`)
- `src/lib/{labels.ts,navigation.ts}`, `src/components/app-shell.tsx`, `src/app/robots.ts`
- `src/app/(app)/equipe/{actions.ts,modules.ts}`, `src/lib/validation/operations.ts`
- `tests/tenant-integrity-migrations.test.ts`

## 6. Migration e integridade

- Migration aditiva `20261217180000_whatsapp_commercial` (181 linhas) com `ModuleKey.WHATSAPP`, 5 tabelas, 5 enums, índices únicos compostos `(companyId, id)`, FKs compostas e FKs de membership; sem `DROP`, `TRUNCATE`, reset ou alteração de dados existentes.
- Aplicada com `prisma migrate deploy` em **PostgreSQL 18.7 isolado** (`manageone_staging` em WSL) e verificada com dados de teste próprios (removidos ao final):
  - 5 bloqueios cruzados confirmados: contato com cliente de outra empresa, conversa com contato de outra empresa, responsável sem vínculo na empresa, mensagem com conversa de outra empresa e autor sem vínculo na empresa;
  - caminhos válidos na própria empresa aceitos;
  - `waMessageId` duplicado na mesma empresa bloqueado;
  - `phoneNumberId` duplicado entre empresas bloqueado.
- Contrato SQL coberto em `tests/tenant-integrity-migrations.test.ts` (novo teste da Etapa 6).
- Nenhum dado real foi tocado; nenhuma migration foi aplicada em Production ou no Neon sandbox.

## 7. Checklist de 26 itens

| # | Item | Estado | Onde foi verificado |
|---|---|---|---|
| 1 | Auditoria do existente antes de alterar código | Atendido | `docs/etapa-6-auditoria-inicial.md` |
| 2 | Reaproveitamento de sessão, permissões, auditoria, criptografia, IA e UI existentes | Atendido | Código existente mantido; sem recriação de módulos |
| 3 | Conta do WhatsApp por empresa com Phone Number ID único | Atendido | Local (testes) + PostgreSQL isolado (unicidade) |
| 4 | Access token cifrado (AES-256-GCM, AAD = Phone Number ID) e verify token em hash | Atendido | Local (testes de criptografia e de action) |
| 5 | Webhook GET com verificação por verify token de conta ativa | Atendido | Local (testes de rota) |
| 6 | Webhook POST com `x-hub-signature-256` e fail-closed sem segredo | Atendido | Local (testes de rota e unitários) |
| 7 | Parsing defensivo de mensagens e status da Meta | Atendido | Local (testes unitários) |
| 8 | Deduplicação de mensagens por `(companyId, waMessageId)` inclusive em corrida | Atendido | Local (testes de serviço) + PostgreSQL isolado |
| 9 | Inbox com conversas, histórico, não lidas e responsável | Atendido | Local (typecheck + build; testes de actions) |
| 10 | Envio manual pela Graph API somente com conta ativa, sem simulação | Atendido | Local (testes com fetch injetado) |
| 11 | Falha de envio registrada como `FALHA` com código, sem vazar token | Atendido | Local (testes) |
| 12 | Atualização de status `delivered`/`read`/`failed` por empresa | Atendido | Local (testes de serviço) |
| 13 | Automação por primeira mensagem e por palavra-chave, com prioridade e normalização | Atendido | Local (testes unitários e de serviço) |
| 14 | Automações restritas a gestor, com pausa/reativação/remoção | Atendido | Local (testes de actions) |
| 15 | IA automática opcional com política, guarda de saída, rate limit e log sem conteúdo; respeita `AiSettings.enabled`, módulo `IA` e cota mensal (`AiUsage`) com reserva atômica e devolução em falha do provedor | Atendido | Local (testes de serviço) |
| 16 | Atendimento humano pausa automações/IA e conversa encerrada reabre com nova mensagem | Atendido | Local (testes de serviço e actions) |
| 17 | Regras de responsável/gestor para assumir e encerrar | Atendido | Local (testes de actions) |
| 18 | Novo `ModuleKey.WHATSAPP` na Equipe, navegação, rótulos, ícone e `robots.ts` | Atendido | Local (testes + typecheck + build) |
| 19 | Isolamento por `companyId` em consultas, actions e webhook | Atendido | Local (testes de isolamento) + PostgreSQL isolado |
| 20 | FKs compostas e de membership impedindo vínculo cruzado no banco | Atendido | PostgreSQL isolado (5 bloqueios) + contrato SQL |
| 21 | Migration aditiva, sem comandos destrutivos, testada em banco isolado | Atendido | PostgreSQL 18.7 em WSL (`manageone_staging`) |
| 22 | Testes automatizados novos | Atendido | Local: 68 testes em 3 arquivos + 1 contrato de migration |
| 23 | Validações obrigatórias (test, typecheck, lint, prisma, build, audit) | Atendido | Local (seção 9) |
| 24 | Checks do GitHub (validate e CodeQL) no PR | Atendido | GitHub Actions: `validate`, `CodeQL` e `Analyze` passaram (seção 12) |
| 25 | Documentação atualizada (auditoria, técnica, relatório) | Atendido | `docs/etapa-6-*`, `docs/ETAPA-6-*` |
| 26 | Preview/Production e bloqueios externos registrados | Atendido | Seções 10, 11 e 13 |

## 8. Testes e resultados (local)

- **Suíte completa (revisão final):** `npm test` → **56 arquivos, 799 testes passando** (eram 51/699 na Etapa 5; +100 testes: `whatsapp-core.test.ts`, `whatsapp-service.test.ts` e `whatsapp-routes-actions.test.ts` + 1 contrato de migration; +3 testes de regressão do HMAC/pepper do verify token na última rodada).
- **Cobertura dos novos testes:** configuração fail-closed, assinatura HMAC (válida, ausente, errada, corpo alterado, segredo vazio), parsing de payloads e status, automação (prioridade, acentos, pausadas, palavras vazias), criptografia (AAD/chave/adulteração), hash do verify token, Graph API (sucesso, erro sem token, timeout/rede, parâmetros inválidos), deduplicação (checagem + P2002), pausa em atendimento humano, reabertura de conversa, IA (sucesso sem logar conteúdo, política, guarda de saída, timeout, rate limit), falha de envio, envio manual (isolamento, sem conta, sucesso, falha, validação), webhook GET/POST (503/401/400/403/200/500), actions de conta/atendimento/automação e auditoria sem segredos.
- **Suíte existente:** sem regressões.

## 9. Validações de build e estáticas (local)

| Verificação | Resultado |
|---|---|
| `npm test` | Passou — 56 arquivos, 799 testes |
| `npm run typecheck` | Passou (0 erros) |
| `npm run lint` | Passou (0 erros) |
| `npx prisma validate` | Schema válido |
| `npx prisma generate` | Client gerado |
| `npm run build` | Passou (rota `/whatsapp` e `/api/webhooks/whatsapp` geradas) |
| `npm audit --audit-level=high` | 0 vulnerabilidades |

## 10. Preview Vercel

- Deploy de Preview (escopo `menu-flow1`, projeto `manageone`, **sem `--prod`**):
  `https://manageone-apynrz7h8-menu-flow1.vercel.app` (deployment
  `dpl_CMmua4zUPD594brVpiWGuZuLmVGE`, target `preview`, status **Ready**).
- A URL está sob Deployment Protection da Vercel (redireciona para login sem
  sessão autorizada), portanto a validação visual autenticada da tela
  `/whatsapp` no Preview depende de login no navegador do proprietário.
- Production **não** foi alterada.

## 11. Migrations e dados

- Uma migration nova, aditiva, testada em PostgreSQL 18.7 isolado (seção 6).
- Nenhuma migration, alteração de dados, credencial ou variável em Production.
- Neon sandbox via workflow continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com 8 empresas reais — exit 3); a validação real usou o PostgreSQL local em WSL.
- `scripts/unlock-account.ts` permanece fora dos commits.

## 12. GitHub Actions (PR)

- **PR:** [#52](https://github.com/techflowindustries/ManageOne/pull/52), aberto para `main` sem merge (dependente dos PRs #50 e #51, ainda abertos).
- **`validate`:** passou no GitHub Actions (run `50078324577`, PostgreSQL 16 descartável + testes + build).
- **CodeQL:** passou (check `CodeQL` e `Analyze (actions)` / `Analyze (javascript-typescript)` verdes; run `50078316687`), sem supressão de alertas. Alertas só são considerados corrigidos quando o GitHub confirma; não houve alerta novo nesta etapa.
- **Mergeability:** PR `MERGEABLE`, estado `CLEAN`; sem merge automático. `main` não foi alterada.

## 13. Riscos residuais e pendências

- Envio e recebimento reais dependem de conta Meta/WhatsApp Business, App Secret e access token autorizados pelo proprietário; nada foi cadastrado em Production e os testes usam mocks com fetch injetado. Sem essas credenciais a tela informa indisponibilidade e o webhook fica desligado, sem simulação.
- Validação autenticada do Preview e qualquer ação em Production dependem de autorização/login explícitos.
- Integração real contra Neon em branch isolada segue bloqueada pelo portão de banco (dados reais); requer banco de teste dedicado.
- Respostas automáticas da IA não têm ferramentas nem acesso a dados internos; assuntos que exigem dados internos, financeiro ou decisão humana ficam para atendimento humano (comportamento intencional).
- O limite de rate limit da IA no WhatsApp é por empresa (30 respostas/5 min), não por contato; abuso distribuído entre contatos pode reduzir respostas automáticas, mas não gera envio indevido.

## 14. Recomendações

- Revisar o PR e só promover após autorização explícita, com as Etapas 4 e 5 integradas antes ou junto.
- Aplicar a migration somente no ambiente autorizado, com `prisma migrate deploy` (nunca `migrate reset`/`db push`).
- Ao autorizar a Meta, configurar `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY` (32 bytes em Base64) e `WHATSAPP_GRAPH_VERSION`, cadastrar a conta em `/whatsapp` e assinar o campo `messages` no app.
- Testar no Preview autenticado: cadastrar conta de teste, enviar mensagem ao número conectado, conferir automação de primeira mensagem/palavra-chave, ativar IA e validar pausa ao assumir atendimento, além de encerrar/reabrir a conversa.

## 15. Estado da branch e critérios de conclusão

- Branch `feature/manage-one-whatsapp-attendance` com commits próprios; PR #52 aberto para revisão **sem merge**. `main` não foi alterada e `scripts/unlock-account.ts` permanece fora dos commits.
- Critérios atendidos: auditoria documentada; W1–W12 resolvidos no código local; inbox, envio manual, webhook, automações, IA e atendimento humano implementados e testados; permissões e isolamento multiempresa cobertos por testes e pelo banco isolado; migration aditiva validada em PostgreSQL; 768 testes, typecheck, lint, prisma e build aprovados; documentação atualizada; Preview gerado; nenhuma operação em Production.
