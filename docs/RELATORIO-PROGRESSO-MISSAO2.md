# Missão 2 — Relatório de progresso (eliminar pendências técnicas autônomas)

Data de referência: **16/12/2026** (horário de São Paulo).
Base: branch `sandbox/mercadopago` em `f91a9cf` (PR #23 mergeada); `main` em
`ff36a21` (não tocada). Deployment de Production
`dpl_4bCeYsaRAUNjBmzQvbuTw9MkhmRd` (`https://manageone-six.vercel.app`)
permaneceu intocado.

> **Regras seguidas:** nenhum merge de PR; nenhum deploy, alteração de
> variável ou migration em Production; nenhum valor secreto lido, impresso ou
> registrado; nenhuma cobrança/pagamento real; nenhuma chamada paga de IA
> (testes com mocks); nenhuma branch apagada; fixtures `pv20261215…`
> preservadas (7 usuários); nenhum serviço contratado; nenhuma mensagem
> comercial enviada. Tudo que dependia de pessoa/credencial ficou registrado
> em [`PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md).

## 1. Resumo por tópico

| # | Tópico | Estado | Evidência principal |
| --- | --- | --- | --- |
| 1 | Validar PR #24 em Preview isolada | **Concluído** | 49/49 asserções; correção `74ffb30` (`/assinatura`); PR #24 aberta, `CLEAN`, checks verdes |
| 2 | Revisar PR #25 (docs) | **Concluído** | 11 markdown, 0 links relativos quebrados, 0 segredos reais; commits `2dafbae` e `6c4adf0`; PR #25 `CLEAN` |
| 3 | Backup e restauração | **Concluído** | Exportação/restauração em branch descartável: 336 linhas, 67 FKs, 0 órfãos, hashes idênticos, restauração total ~2,5 s; scripts da VPS na PR #26 (`cf7b543`) |
| 4 | Segurança GitHub (OP-12/OP-18) | **Auditado; aplicado o compatível** | `delete_branch_on_merge=true`; flags de secret scanning não-provedor/validity checks permanecem `disabled` (limitação de conta/plano); protections conferidas |
| 5 | Neon (backup, integridade, índices, segurança) | **Auditoria somente leitura concluída** | 16 migrações ok, 32 tabelas, 67 FKs, 114 índices, 0 inválidos; 33 FKs sem índice de cobertura; nada alterado |
| 6 | Cron e conciliação | **Concluído** | 19 testes com mocks na PR #27 (`711672f`); limitações documentadas |
| 7 | IA (falhas, limites, isolamento) | **Concluído** | 32 testes com mocks na PR #28 (`bba6656`); sem chamadas pagas |
| 8 | Performance (benchmark local) | **Concluído; nenhum gargalo comprovado** | 19 consultas no sandbox somente leitura; planos 0,03–1,73 ms; build 103 kB shared; nenhuma correção aplicada |
| 9 | Monitoramento | **Auditado; sem alteração de código** | `/api/health` mínimo, `AuditLog`, logs por prefixo; sem logger/alertas dedicados (OP-19) |
| 10 | Organização do repositório | **Levantado; nada apagado** | 24 branches remotas (22 além das principais): 9 ancestrais, 5 de PRs antigas, 8 de PRs abertas; 14 candidatas a limpeza |
| 11 | Checklist automatizado de lançamento | **Concluído** | `scripts/launch-checklist.mjs` + `npm run checklist:launch` na PR #29 (`5f9348a`); validado com mock/sandbox e `--tests --build` |
| 12 | Documentação e relatório de progresso | **Concluído** | Este relatório + `PENDENCIAS-OPERACIONAIS`, `LANCAMENTO`, `TESTES`, `PAGAMENTOS`, `GMAIL`, `BACKUP-RECUPERACAO` |
| 13 | Execução autônoma | **Concluída com bloqueios registrados** | Bloqueios: ferramentas ausentes (`pg_dump` etc.), flags GitHub por plano, credenciais/decisões humanas |
| 14 | Relatório final | **Este documento** | Consolidação dos 14 tópicos e das PRs/commits |

## 2. Detalhamento dos tópicos

### 2.1 PR #24 — validação em Preview isolada (concluído)

- **O que foi feito:** o branch `fix/login-grace-access-rule` foi implantado
  em Previews isoladas com `SUBSCRIPTION_GRACE_DAYS=5` apenas no deployment
  (`vercel deploy --env`, projeto sem Git conectado):
  `dpl_83867ihHdHFJ51K1aQnUMtpF3Z4d` (`66c4fa3`) e
  `dpl_D15u4jKZb9T5nPQaheVmYBZsrmgV` (`74ffb30`). A validação usou dados
  fictícios `pr24.*` no Neon sandbox e cobriu: health; assinatura `ativa`,
  `carencia`, `fora`, `vencida`, `cancelada`, `suspensa`, `pendente` e
  `semperiodo`; funcionário com módulo restrito; `next` interno e
  `//evil...`; login, painel, guards e tela `/assinatura`.
- **Defeito real encontrado:** na primeira execução (47/48), `VENCIDA` dentro
  da carência era bloqueada no login/painel/guards, mas a tela `/assinatura`
  mostrava a assinatura como ativa com “-1 dias restantes”.
- **Correção `74ffb30`:** `src/app/(app)/assinatura/page.tsx` passou a usar
  `hasModuleAccess` e exibe “Em carência (venceu há N dias)”; a tela admin
  `/admin/empresas/[id]` também passou a usar `hasModuleAccess`; testes de
  regressão em `tests/payments-billing.test.ts` e
  `tests/payments-launch-readiness.test.ts`. Branch com **37 arquivos / 457
  testes**, `typecheck`, `lint` e `build` ok.
- **Resultado final:** **49/49 asserções, 0 falhas**.
- **Limpeza e evidência:** fixtures `pr24.*` removidas do sandbox (7 usuários
  `pv20261215.*` preservados); bypass temporário revogado (0 bypasses,
  `ssoProtection` ativo); registro no `docs/VALIDACAO-FUNCIONAL-PREVIEW.md` do
  branch (commit `0993b94`). PR #24 aberta, `MERGEABLE`, `CLEAN`, checks
  `validate`, Analyze (actions), Analyze (javascript-typescript) e CodeQL
  verdes. **Não mergeada.**

### 2.2 PR #25 — revisão de documentação (concluído)

- **Auditoria estática** dos docs do branch `docs/pendencias-operacionais-20261215`:
  11 arquivos markdown, **0 links relativos quebrados**, nomes de variáveis
  apenas em exemplos/placeholders (falsos positivos), **nenhum segredo real**.
- **Commits adicionados ao branch:**
  - `2dafbae` — registra a validação da PR #24 em Preview e atualiza as
    contagens (457 testes).
  - `6c4adf0` — registra o teste técnico de backup/restauração em branch
    descartável (`BACKUP-RECUPERACAO.md` §7, seções renumeradas).
- **Estado:** PR #25 aberta, `MERGEABLE`, `CLEAN`, checks `validate`, Analyze
  e CodeQL verdes. **Não mergeada.**

### 2.3 Backup e restauração (concluído)

- **Limitação do ambiente:** `pg_dump`, `pg_restore`, `psql`, `docker`, `7z`,
  `age`, `gpg` e `openssl` estavam ausentes; havia Node com `pg`, `tar` e Git
  Bash. Foi usada exportação lógica em JSON via `pg` (somente leitura),
  cifragem própria e restauração em branch descartável.
- **Fonte:** Neon sandbox (`green-cloud-51888815`, branch `production`,
  **somente leitura**): 31 tabelas da aplicação, 336 linhas, 67 FKs,
  114 índices, 0 constraints não validadas.
- **Dump e criptografia:** JSON 128.437 B → gzip 29.329 B → arquivo cifrado
  29.378 B (`manageone-sandbox-20261216030942.dump.json.gz.enc`), AES-256-GCM
  com chave derivada por scrypt (senha aleatória só em memória) + AAD
  `manageone-backup-v1` + SHA-256 (`46c86fa8…09924`). Adulteração de 1 byte
  rejeitada; senha errada rejeitada.
- **Destino descartável:** branch `restore-test-20261216` no sandbox, zerada
  (`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`) e migrada com
  `prisma migrate deploy` (16 migrações, 32 tabelas públicas). 336 linhas
  inseridas em ordem topológica de FKs, em transação; contagens e hashes
  canônicos (`row_to_json` ordenado) idênticos aos da origem; **67 FKs com 0
  linhas órfãs**; 0 constraints não validadas; 114 índices.
- **Tempos:** branch 2,0 s; exportação 1,0 s; cifragem 0,1 s; migrações 4,2 s;
  decifragem 0,1 s; restauração 0,8 s; validação 1,7 s; **restauração total
  2,5 s**; ciclo completo 16,2 s.
- **RPO/RTO e retenção:** a meta gratuita segue RPO de até 24 h (dump diário
  cifrado fora do Neon + PITR nativo de 6 h) e RTO de 1–2 h (o tempo técnico
  medido para o volume atual foi de segundos; o RTO real inclui decisão e
  validação humana). Retenção sugerida: 7 diários + 8–12 semanais + 12
  mensais, em dois locais privados, com chave em cofre separado. Recuperação
  de incidente e proibições em Production estão em
  [`BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §8.
- **Dependências externas:** a rotina periódica de Production para guarda
  externa continua dependendo da responsável (OP-13); o teste trimestral
  deve ser repetido; `pg_dump`/`pg_restore` da versão 18 seguem recomendados
  quando disponíveis.
- **Correções nos scripts da VPS:** 4 defeitos corrigidos no branch
  `fix/backup-scripts-vps`, commit `cf7b543` → **PR #26** (aberta, `CLEAN`,
  checks verdes): redação de credencial no log (`redact_db_url`), `read_env`
  tolerante a chave opcional ausente (`|| true` com `pipefail`), `prune` com
  `nullglob`/`.dump.enc`, e `trap cleanup`/`TEST_DB_CREATED` no
  `restore-test.sh`; `deploy/README.md` alinhado. Temp files e branch
  descartável removidos.

### 2.4 Segurança do GitHub (auditado; aplicado o que era compatível)

- **Repositório:** público, de conta pessoal (`techflowindustries`, plano
  `null`); `allow_squash/merge_commit/rebase=true`, `allow_auto_merge=false`,
  `allow_update_branch=false`, `web_commit_signoff_required=false`,
  `has_discussions=false`. Sem rulesets.
- **Aplicado:** `delete_branch_on_merge=true` (confirmado no GET; não apaga
  nada retroativamente).
- **Bloqueado por conta/plano (OP-18):**
  `secret_scanning_non_provider_patterns` e `secret_scanning_validity_checks`
  enviados como `enabled` via `PATCH` retornaram HTTP 200, mas permaneceram
  `disabled` no GET. Estado atual: `secret_scanning=enabled`,
  `push_protection=enabled`, `dependabot_security_updates=enabled`.
- **Actions:** `enabled=true`, `allowed_actions=selected` (ações do GitHub e
  verificadas; nenhum padrão de terceiros),
  `sha_pinning_required=false`; permissão padrão do workflow `read` e
  `can_approve_pull_request_reviews=false`. Workflows do repositório declaram
  `permissions: contents: read`.
- **Proteções de branch:** `main` e `sandbox/mercadopago` exigem o check
  `validate` (app_id 15368), `strict=true`, `enforce_admins=true`,
  `required_approving_review_count=0`, `dismiss_stale=true`,
  `force_pushes=false`, `deletions=false`.
- **Alertas:** CodeQL 0 abertos; secret scanning 0 abertos; Dependabot 24
  abertos (17 medium, 6 high, 1 low; nodemailer 20, postcss 4) referentes ao
  lock da `main` antiga (superseded pela PR #22; `npm audit --audit-level=high`
  retorna 0 na sandbox).
- **Novo alerta CodeQL na PR #29:** 1 alerta alto
  (`js/clear-text-logging`) em `scripts/launch-checklist.mjs` porque o valor
  de `item.detail` (vindo de respostas HTTP) chegava ao `console.log`. As
  checagens HTTP passaram a derivar apenas booleanos e exibir mensagens
  estáticas; corrigido em `5f9348a`.

### 2.5 Neon — auditoria somente leitura (concluída; nada alterado)

Sessão aberta com `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`.
Nenhuma connection string, credencial ou dado de linha foi impresso.

- **Production (`patient-dew-33597699`, branch `main`):** PostgreSQL 18.7,
  10,13 MB, 16 migrações ok, 32 tabelas, 67 FKs, 0 não validadas,
  114 índices, 0 inválidos, 0 RLS, 1 conexão, `max_connections=112`,
  extensão somente `plpgsql`; papel atual `rolsuper=false`,
  `rolcreatedb=true`, `rolcreaterole=true`, `rolbypassrls=true`.
- **Sandbox (`green-cloud-51888815`, branch `production`):** PostgreSQL
  18.7, 10,84 MB, 17 registros em `_prisma_migrations` (16 ok + 1
  `rolled_back` `20261214235000_gmail_mailbox`), 32 tabelas, 67 FKs,
  114 índices, `max_connections=901`.
- **Índices:** 33 FKs sem índice de cobertura em ambos (ex.:
  `Appointment(serviceId)`, `Quote(customerId)`,
  `Payment(subscriptionId)→Subscription`, `Payment(confirmedById)→User`);
  0 grupos de índices duplicados; índices não-únicos com `idx_scan=0`: 43
  em Production e 34 no sandbox (estatísticas ainda novas).
- **Projetos:** `history_retention_seconds=21600` (6 h) nos dois,
  `allowed_ips=[]`, `protected_branches_only=false`,
  `block_public_connections=false`, `enable_logical_replication=false`,
  `hipaa=false`; autoscaling de Production `0.25/0.25 CU`, sandbox
  `0.25/2 CU`; `suspend_timeout_seconds=0`; branches principais
  `protected=false`. Branches de Production: `main`,
  `preview-manageone-pr5-20261215`, `backup-prod-20261215`,
  `verify-manageone-prod-migrations-20261215`; sandbox: `production`,
  `backup-sandbox-20261215`.
- **Observação de SSL:** `current_setting('ssl')` reportou `"off"` na sessão
  aberta pelo `pg` (a confirmar com `sslmode=verify-full`; a conexão não foi
  alterada).
- **Avaliação:** os 33 FKs sem índice são higiene de performance e não
  bloqueiam backup/lançamento; com o volume atual não houve gargalo no
  benchmark. Qualquer índice novo/removido exige migration e decisão humana.
  Restrição de rede (OP-14) e retenção/rotina de backup (OP-13) seguem como
  decisões humanas. Nenhuma recomendação foi aplicada.

### 2.6 Cron e conciliação (concluído — PR #27)

- **Rota `GET /api/cron/payments`:** sem `CRON_SECRET` → `503
  {ok:false,reason:"cron_nao_configurado"}`; autenticação por
  `Authorization: Bearer` (case-insensitive) ou `x-cron-secret` com
  `timingSafeEqual`; recorrência `CARD_RECURRING` (lote de 50 por
  `updatedAt asc`); cursor Pix com `upsert` + keyset `(createdAt, id)` +
  lote 50 + `updateMany` compare-and-set; expiração de `PENDENTE` quando
  `processWebhook` retorna `pedido_pendente` e `pixExpiresAt + 2h < now`;
  auditoria `payments.reconciliation_run`; `vercel.json` com cron diário
  `0 6 * * *` e `maxDuration 30`.
- **Testes:** `tests/cron-payments-route.test.ts` com **19 testes** e mocks
  (auth, `503`/`401`, lote/cursor, compare-and-set, concorrência, falhas,
  expiração, auditoria). Branch `test/cron-reconciliation-coverage`
  (`711672f`, **PR #27**): **38 arquivos / 471 testes**; `tsc --noEmit` e
  `eslint .` sem erros; checks verdes. **Não mergeada.**
- **Limitações documentadas em [`PAGAMENTOS.md`](PAGAMENTOS.md) §5:** o cron
  diário do Hobby pode deixar uma falha sem correção por até ~24 h; o cursor
  Pix só avança após o lote de 50; a recorrência não tem paginação
  persistente (até 50 por execução); não há lock global (a ativação
  idempotente impede período duplicado, mas não leituras simultâneas). Para o
  volume atual, a cadência diária atende como linha de base; um agendador
  externo horário (autenticado pelo `CRON_SECRET`) é recomendado e depende de
  decisão humana (OP-03/OP-09).

### 2.7 IA (concluído — PR #28)

- **Cobertura criada:** `tests/ai-service.test.ts`, **32 testes** com mocks de
  `@/lib/config`, `@/lib/db`, `@/lib/audit`, `@/lib/ai/tools` e `fetch`
  global (nenhuma chamada real ao provedor; custo zero).
- **Cenários cobertos:** provedor não configurado (`not-configured` sem tocar
  banco/rede/auditoria); política (`prompt_injection`, `cross_tenant`,
  `secret_request`, inclusive pergunta contendo `gsk_`) bloqueando antes de
  gravar ou chamar o provedor; limites de uso (padrão 100 mensagens, limite
  0, limite atingido, reserva atômica em concorrência com `count 0`); registro
  de tokens de entrada/saída (e nulo quando ausente); payload enviado
  (`model`, `temperature: 0.2`, `max_tokens: 700`, timeout, histórico reverso
  take 8); conversa por `companyId + userId`; redação de valor secreto longo
  em mensagem/título/auditoria; isolamento entre empresas; HTTP 429/500/503,
  erro de rede, timeout, JSON inválido, conteúdo vazio; falha ao salvar e ao
  estornar cota; guarda de saída (resposta que afirma ter aprovado pagamento é
  substituída e auditada); propostas válidas/fora da allowlist; proposta não
  executada sem confirmação; `confirmAiAction`; `getConversation` e
  `resetConversation`.
- **Limitações observadas (não alteradas):** não há retry/backoff automático
  para 429/5xx (a cota é devolvida e o usuário tenta de novo); se o processo
  morrer entre a reserva e o estorno, a mensagem fica contada (janela
  pequena); a política bloqueia `gsk_`/chaves internas antes de gravar.
- **Resultado:** branch `test/ai-service-coverage` (`bba6656`, **PR #28**):
  **38 arquivos / 484 testes** (452 da base + 32); `tsc --noEmit` e
  `eslint .` sem erros; checks verdes. **Não mergeada.**

### 2.8 Performance — benchmark local isolado (concluído; nenhuma correção)

- **Método:** banco **sandbox** somente leitura, `EXPLAIN (ANALYZE, BUFFERS,
  FORMAT JSON)` + 5 execuções cronometradas de 19 consultas representativas
  (dashboard, relatórios, pagamentos, sessão/cursor, dedupe de webhook,
  `SELECT 1`). Nenhuma carga foi enviada a Production.
- **Volume do sandbox:** `AuditLog` 113, `CompanyModule` 56, `Session` 46,
  `Payment` 22, `Notification` 17, `_prisma_migrations` 17, `RateLimit` 12,
  `User` 10; 32 tabelas. (Observação: a tabela de rate limit é `RateLimit`,
  não `LoginAttempt`.)
- **Resultados:** `SELECT 1` ≈ 13,9 ms (round-trip de rede); tempo de plano
  das consultas 0,03–1,73 ms; medianas 13,6–16,4 ms dominadas pela latência de
  rede. Todos os planos usaram índice, exceto Seq Scan em tabelas minúsculas
  (`Payment`, `Subscription`, fila Pix, `Session`). Estatísticas:
  `Appointment seq:192/idx:1432`, `Payment seq:243/idx:249`,
  `Session seq:388/idx:536`. Índices por tabela: `Payment` 8, `Product` 6,
  `Subscription` 6, `Appointment` 5, `Customer` 5, `Quote` 5,
  `WebhookEvent` 5, `WorkOrder` 5, `AuditLog` 4, `Session` 4.
- **Build (`npm run build` na sandbox):** exit 0, `Compiled successfully in
  7.6s`; First Load JS compartilhado **103 kB** (chunks 46,6 kB + 54,2 kB);
  rotas dinâmicas ~103–121 kB; `/assinatura` 128 kB; `/cadastro` e
  `/onboarding` 143–144 kB. Único aviso: `package.json#prisma` depreciado
  (Prisma 7).
- **Camada de serviços revisada:** `dashboard.ts` usa `Promise.all` (20
  consultas + série de receita de 6 meses); `reports.ts` usa `Promise.all` +
  `$queryRaw` para receita por dia, com teto `MAX_EXPORT_ROWS=20_000` nas
  exportações; `tests/services-performance.test.ts` já cobre regressão.
- **Conclusão:** nenhum gargalo comprovado no volume atual; **nenhuma
  alteração de performance foi feita**. Responsividade visual das páginas não
  foi avaliada nesta missão (sem navegador/alterou-se UI); recomenda-se
  conferência manual. Não houve teste de carga.

### 2.9 Monitoramento (auditado; sem alteração de código)

- **Health check:** `src/app/api/health/route.ts` é público e minimalista:
  `{status:"ok"|"degraded"}`, HTTP 200/503, `no-store`, sem revelar
  configuração.
- **Auditoria:** `audit()` em `src/lib/audit.ts` grava `AuditLog` e nunca
  derruba a operação (`console.error("[audit] ...")` em falha). Ações
  auditadas incluem `ai.*` (envio, bloqueio de pedido/resposta, erro do
  provedor, execução/recusa de ferramenta), `auth.*`,
  `payment.pix_order_created`, `payment.webhook_failed`,
  `payments.reconciliation_run`, `subscription.*`, `gmail.*`, entre outras.
- **Logs atuais:** `console.error`/`console.warn` estruturados por prefixo
  (`[cron/payments]`, `[mp/webhook]`, `[ai]`, `[billing]`, `[gmail/...]`,
  `[forgot-password]`, `[health]`, `[app-error]`), com detalhes truncados.
  `gmail-mailer` loga `[gmail/password-reset] envio recusado` com
  status/detalhe truncado; o webhook audita `payment.webhook_failed` com
  `topic`/`resourceId`/`transient`/`status`; `forgot-password` loga falha sem
  provedor/segredo; `error.tsx` loga `[app-error]`.
- **Lacunas:** não existe logger/monitoramento dedicado, alertas automáticos
  nem painel de status detalhado; no Hobby não há alerta nativo de falha do
  cron. **Decisão humana registrada na OP-19:** monitor de uptime externo
  apontando para `/api/health` com alerta em `503`, revisão periódica dos logs
  da Vercel e consulta ao `AuditLog` para `payment.webhook_failed`. Nada foi
  contratado nem configurado nesta missão.

### 2.10 Organização do repositório (levantado; nada apagado)

- **`delete_branch_on_merge=true`** aplicado (não apaga nada retroativamente).
- **Branches remotas:** 24 no total incluindo `main` e `sandbox/mercadopago`
  (22 além dessas, antes do push desta branch de documentação):
  - **9 já ancestrais de `sandbox/mercadopago`:** `chore/ci-main-and-actions-hardening`
    (`3142daa`), `chore/performance-and-eslint` (`355ac31`),
    `feat/mercadopago-only-billing` (`f9b61c8`), `fix/auth-hardening`
    (`8ca716e`), `fix/documents-and-support` (`c4d4f0c`),
    `fix/legacy-pix-cancellation` (`c35df5d`), `fix/operations-integrity`
    (`315ee87`), `fix/tenant-audit-hardening` (`9d6ef9b`) e
    `fix/webhook-dedupe-stable-event-time` (`6f5bf32`).
  - **5 de PRs antigas já resolvidas:** `fix/payment-activation-row-lock`
    (PR #3 mergeada), `fix/pix-reconciliation-cursor` (PR #5 mergeada),
    `fix/honor-paid-recurring-before-cancel` (PR #6 mergeada),
    `fix/preserve-cancellation-on-paid-reconcile` (PR #7 mergeada) e
    `fix/cron-pix-reconciliation-fairness` (PR #4 **fechada sem merge**,
    substituída pelo cursor persistente — heads não são ancestrais por
    histórico reescrito, mas os merges estão na sandbox).
  - **8 branches de PRs abertas:** Dependabot #14 e #15 (superseded pela
    #22), #24, #25, #26, #27, #28 e #29. As PRs abertas são #22 (release
    `main` ← `sandbox/mercadopago`), #24, #25, #26, #27, #28 e #29; a branch
    desta documentação (`docs/relatorio-missao2-20261216`) também é aberta
    como PR.
- **Recomendação:** após revisão, apagar as 14 branches antigas
  incorporadas/resolvidas; manter as das PRs abertas e a Issue #1. **Nenhuma
  branch foi apagada; nenhuma PR foi mergeada ou fechada.**
- **Fora dos commits:** `scripts/unlock-account.ts` permanece não rastreado e
  não foi incluído em commit algum.

### 2.11 Checklist automatizado de lançamento (concluído — PR #29)

- **Arquivos:** `scripts/launch-checklist.mjs` e o atalho
  `npm run checklist:launch` no `package.json` (branch
  `feat/launch-checklist`, commit `5f9348a`; **PR #29**, aberta, `CLEAN`,
  checks verdes; **não mergeada**).
- **Estados distintos:** `AUSENTE`, `PRESENTE` (existe, mas não validado ou
  com formato inválido), `VALIDADO`, `FALHA`, `PULADO`.
- **O que verifica:**
  - variáveis obrigatórias presentes/validadas **sem imprimir valores**
    (`DATABASE_URL` formato PostgreSQL, `APP_URL` https, `CRON_SECRET` ≥24
    caracteres, `MERCADOPAGO_ENV` `test`/`production`, tokens/chaves do
    Mercado Pago presentes, flags booleanas, `AI_BASE_URL`/`AI_API_KEY`/
    `AI_MODEL`, `SUPPORT_EMAIL`/`SUPPORT_WHATSAPP`, `LEGAL_COMPANY_NAME`/
    `LEGAL_CNPJ` com dígitos verificadores de CNPJ/CPF/`LEGAL_ADDRESS`);
  - e-mail (Gmail com 4 variáveis + redirect URI + chave de 32 bytes em
    Base64; ou SMTP com 5 variáveis) e consolidação `email.ready`;
  - documentos legais + existência das 4 páginas (`/termos`, `/privacidade`,
    `/cancelamento`, `/dados`);
  - banco via Prisma somente leitura (`SELECT 1`, migrações aplicadas/
    pendentes/revertidas em `_prisma_migrations`, tabelas públicas e FKs não
    validadas);
  - webhook (rota, segredo; `--online`: GET disponível e POST sem assinatura
    rejeitado), cron (rota, `vercel.json`, segredo; `--online`: sem credencial
    e Bearer inválido devem dar 401, **nunca** chama com o segredo real) e
    health (`--online`: HTTP 200 `{status:"ok"}`);
  - segurança local (workflow com `permissions: contents: read`, Dependabot,
    `.env` ignorado, `.env.example`); `security.github` opcional fica
    `PULADO`;
  - testes (`--tests`: vitest + typecheck + lint) e build (`--build`).
- **Opções:** `--env-file <arquivo>` (repetível, não sobrescreve o ambiente),
  `--online`, `--no-db`, `--tests`, `--build`, `--strict`, `--json`,
  `--help`; exit 0 (sem bloqueio obrigatório), 1 (bloqueio) ou 2 (erro
  inesperado).
- **Defeitos encontrados e corrigidos durante a validação:**
  1. `--tests --build` falhava no Windows com `EPERM` ao renomear a DLL do
     engine do Prisma: a checagem de banco (que importa `@prisma/client`)
     rodava antes do build e mantinha o engine carregado. Corrigido rodando
     testes/build antes de importar o Prisma (resultados continuam agrupados
     por área).
  2. Aviso `DEP0190` do Node no runner do npm: substituído por string única
     com `shell: true` (apenas argumentos fixos do script).
  3. Alerta CodeQL alto `js/clear-text-logging` (PR #29): as checagens HTTP
     passaram a derivar apenas booleanos e exibir mensagens estáticas
     (`5f9348a`).
- **Validação:** `node --check` ok; offline sem env mostra `AUSENTE` e exit 1
  (esperado); harness com env fictício + servidor HTTP mock + banco sandbox
  somente leitura → `VALIDADO` para banco/migrações/integridade (16 aplicadas,
  0 pendentes, 1 revertida; 32 tabelas, 67 FKs, 0 não validadas), webhook,
  cron, health, e-mail e legal, exit 0, **`VAZAMENTOS=[]`** (nenhum valor
  fictício nem connection string apareceu na saída); `--tests --build` →
  vitest 452 testes, typecheck/lint sem erros, build ok, exit 0; `--json`
  devolveu JSON válido.
- **Limitações:** credenciais Mercado Pago/IA não são validadas contra os
  provedores (ficam `PRESENTE`, evitando chamadas/custo); envio real de e-mail
  não é testado; proteções do GitHub não são consultadas pelo script;
  `APP_URL` local/http fica `PRESENTE` (não `VALIDADO`); `--strict` trata
  `PRESENTE` obrigatório como bloqueio; `--online` deve apontar para o
  ambiente que se quer verificar (não foi rodado contra Production).

### 2.12 Documentação e relatório de progresso (concluído)

- Atualizados: [`PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md)
  (OP-03, OP-05, OP-10, OP-11, OP-12, OP-13, OP-14, OP-18, nova OP-19, §7),
  [`LANCAMENTO.md`](LANCAMENTO.md) (PRs #25–#29, auditorias GitHub/Neon,
  benchmark, checklist, monitoramento, pendências restantes),
  [`TESTES.md`](TESTES.md) (novos arquivos de teste, contagens por branch,
  benchmark, build, checklist, CI), [`PAGAMENTOS.md`](PAGAMENTOS.md)
  (limitações da conciliação e testes da PR #27),
  [`GMAIL.md`](GMAIL.md) (checklist de formato e logs de falha) e
  [`BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) (auditoria Neon de
  16/12/2026 na §1).
- Criado este `docs/RELATORIO-PROGRESSO-MISSAO2.md`.
- Links relativos e ausência de segredos foram conferidos com a auditoria
  estática usada na PR #25 (`pr25-doc-audit.cjs`).

### 2.13 Execução autônoma — bloqueios e decisões

- **Ferramentas de backup ausentes na máquina:** `pg_dump`, `pg_restore`,
  `psql`, `docker`, `7z`, `age`, `gpg`, `openssl` → contornado com exportação
  lógica via Node/`pg` e criptografia própria; scripts da VPS corrigidos em
  PR separada (#26).
- **GitHub (OP-18):** as flags de padrões não-provedor e validity checks não
  sobem por API nesta conta (limitação de plano/conta); registrado como
  decisão humana. `delete_branch_on_merge` foi aplicado por ser de baixo
  risco.
- **Sem credenciais/decisões humanas:** tudo que depende de Gmail/SMTP,
  dados legais, suporte, conta Mercado Pago, plano Vercel, revisão/merge de
  PRs (#22, #24 a #30), limpeza de branches, rotina externa de backup,
  restrição de rede do Neon, fixtures e monitoramento externo ficou
  registrado em [`PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md)
  (OP-01 a OP-19).
- **Sem custo:** nenhuma chamada paga de IA, nenhuma cobrança real, nenhum
  serviço/plano contratado.
- **Produção intocada:** nenhum deploy, alteração de env, migration ou dado em
  Production; as variáveis de Production foram conferidas apenas por
  nome/escopo em 15/12/2026.

### 2.14 PRs, commits e verificações finais

| PR | Branch | Commit(s) de referência | Estado |
| --- | --- | --- | --- |
| #22 | `sandbox/mercadopago` → `main` | `f91a9cf` | Aberta, `CLEAN`; **não mergeada** (`main` em `ff36a21`) |
| #24 | `fix/login-grace-access-rule` | `0993b94` (doc), `74ffb30` (fix) | Aberta, `CLEAN`, checks verdes; validada 49/49 |
| #25 | `docs/pendencias-operacionais-20261215` | `2dafbae`, `6c4adf0` | Aberta, `CLEAN`, checks verdes |
| #26 | `fix/backup-scripts-vps` | `cf7b543` | Aberta, `CLEAN`, checks verdes |
| #27 | `test/cron-reconciliation-coverage` | `711672f` | Aberta, `CLEAN`, checks verdes; 471 testes no branch |
| #28 | `test/ai-service-coverage` | `bba6656` | Aberta, `CLEAN`, checks verdes; 484 testes no branch |
| #29 | `feat/launch-checklist` | `252e9da`, `5f9348a` (fix CodeQL) | Aberta, `CLEAN`, checks verdes |
| #30 | `docs/relatorio-missao2-20261216` (esta documentação) | `9297186` + ajuste de referência | Aberta para `sandbox/mercadopago`; só markdown; inclui os commits da PR #25 |
| #14 / #15 | Dependabot | `15a2b73`, `599f3c1` | Abertas contra `main`; superseded pela #22; não alteradas |
| #23 | `docs/validacao-funcional-preview-20261215` | merge em `f91a9cf` | Mergeada anteriormente |

- **Testes:** base `f91a9cf` = **452** (37 arquivos); PR #24 = **457**;
  PR #27 = **471** (38 arquivos, +19); PR #28 = **484** (38 arquivos, +32);
  PR #29 mantém 452 no branch (script validado por harness e
  `--tests --build`). `typecheck` e `lint` verdes nos branches alterados.
- **PR #24 (validação funcional):** **49/49** na execução final; correção
  `74ffb30`; fixtures `pr24.*` removidas; bypass revogado.
- **Backup/restauração:** 336 linhas, 67 FKs, 0 órfãos, hashes idênticos,
  restauração total ~2,5 s, ciclo 16,2 s; branch descartável removida.
- **Segurança:** `delete_branch_on_merge=true`; proteções de `main` e
  `sandbox/mercadopago` mantidas; 0 alertas CodeQL/secret scanning abertos;
  flags não-provedor/validity checks bloqueadas por conta/plano (OP-18);
  alerta CodeQL da PR #29 corrigido em `5f9348a`.
- **IA e cron:** cobertos por mocks (32 + 19 testes), sem chamadas reais,
  pagas ou cobranças.
- **Performance:** benchmark local no sandbox (somente leitura) + build;
  nenhum gargalo comprovado; nenhuma correção aplicada.
- **Checklist:** validado com env fictício/servidor mock/banco sandbox
  (`VAZAMENTOS=[]`), `--tests --build` e `--json`.
- **Pendências humanas/credenciais:** ver a tabela OP-01 a OP-19 em
  [`PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md); nenhuma foi
  marcada como resolvida sem evidência. **O produto não é declarado pronto
  para venda enquanto houver pendências críticas** (Gmail/SMTP em Production,
  dados legais, validação real de cobrança/flags do Mercado Pago, plano
  compatível da Vercel, revisão/merge das PRs e backup periódico externo).
