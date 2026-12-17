# Etapa 4 — Production Validation & Reliability (IA)

Documentação técnica da infraestrutura de IA após a Etapa 4. A etapa inclui **uma
migration aditiva**, `20261217100000_ai_health_alert_dedupe`, que cria a tabela
`AiHealthAlert` para deduplicar alertas internos de saúde no PostgreSQL. As demais
mudanças são de código/configuração e reutilizam tabelas já existentes
(`AiUsageLog`, `AutonomousTask`, `AutonomousTaskStep`, `AutonomousApproval`,
`AutonomousSchedule`, `AutonomousAuditLog`, `Notification`).

> Este documento **não** contém segredos. Nomes de variáveis são listados, valores nunca.

## 1. Arquitetura de observabilidade

Fluxo:

```
Requisição /api/ai/chat ou /api/ai/autonomous/*
        │
        ▼
orchestrator / engine ──► recordAiUsageLog()  (AiUsageLog)
        │                     ├─ status (SUCCESS | ERROR | BLOCKED | RATE_LIMITED | TIMEOUT | PROVIDER_UNAVAILABLE)
        │                     ├─ agentDomain, endpoint, provider, model
        │                     ├─ duração, tokens, custo estimado (quando tarifas configuradas)
        │                     ├─ errorCode / errorMessage redigidos
        │                     └─ metadata sanitizada (chaves sensíveis redigidas, limites de profundidade/array/string)
        ▼
getCompanyAiMetrics(companyId, { days })  ──► agregados por empresa (sempre com companyId no WHERE)
        │
        ├──► GET /api/ai/status        (diagnóstico; `resilience` apenas para gestores)
        ├──► GET /api/ai/health        (relatório "Saúde da IA"; apenas gestores; no-store)
        └──► /operacoes-autonomas?tab=saude  (aba "Saúde da IA" na UI; apenas gestores)
```

### Métricas expostas em `getCompanyAiMetrics`

- Requisições: `totalRequests`, `successCount`, `errorCount`, `blockedCount`,
  `rateLimitedCount`, `timeoutCount`, `errorRate`.
- Latência: `averageDurationMs` e `p95DurationMs` (percentil 95 via
  `percentile_cont(0.95)`; fallback 0 quando não há amostras).
- Tokens: `totalInputTokens`, `totalOutputTokens`, `totalTokens`.
- Custo estimado: `estimatedCost` com `configured`, `currency: "USD"`,
  `estimatedUsd` (ou `null` quando as tarifas não estão configuradas).
- Erros: `errorsByAgent`, `errorsByEndpoint`, `recentErrors` (limitado).
- Falhas do provedor: `providerFailures` (`total`, `rateLimited`, `timeout`,
  `unavailable`, `other`).
- Cotas: `quotas` (`period`, `limit`, `used`, `remaining`, `usagePercent`).
- Operações autônomas: `autonomousOperations` (tarefas totais/em andamento/
  aguardando aprovação/concluídas/falhas/parciais, agendamentos ativos/vencidos/
  com falha, locks expirados, aprovações pendentes/vencidas/decididas/rejeitadas).

Metadados nunca devem conter prompts completos, respostas do modelo, tokens,
chaves de API, senhas, `DATABASE_URL` ou `CRON_SECRET`. `sanitizeObservabilityMetadata`
aplica redação por chave sensível e `redactSecrets`, limita profundidade (3),
chaves (40), arrays (20 itens) e strings (500 caracteres).

## 2. Resiliência do provedor Groq (`src/lib/ai/core/provider.ts`)

- **Timeout configurável** por requisição (`AI_TIMEOUT_MS`).
- **Retry limitado** para 429, 408, 5xx, erro de rede, timeout e JSON inválido.
  - Backoff exponencial + jitter: `base * 2^tentativa` com teto `AI_RETRY_MAX_DELAY_MS`.
  - `Retry-After` (segundos ou data HTTP) é respeitado, limitado ao teto.
  - `4xx` definitivos (ex.: 400/401/403/404) **não** repetem.
- **Circuit breaker por modelo**: após `AI_CIRCUIT_FAILURE_THRESHOLD` falhas
  consecutivas de disponibilidade, o circuito abre por `AI_CIRCUIT_COOLDOWN_MS`;
  novas chamadas recebem `PROVIDER_UNAVAILABLE` sem tocar no provedor. Após o
  cooldown, permite-se **apenas uma** sondagem half-open por vez (`probeInFlight`):
  chamadas concorrentes durante a sondagem recebem `PROVIDER_UNAVAILABLE` com
  `retryAfterSeconds` sem chamar o provedor. Sucesso fecha o circuito; falha de
  disponibilidade reabre; retornos terminais (4xx, resposta truncada/vazia)
  liberam o probe sem prender o circuito em half-open.
- **Limite de concorrência** (`AI_MAX_CONCURRENT`) com semáforo e fila.
- **Respostas anormais**: JSON inválido e resposta vazia retornam códigos
  controlados (`PROVIDER_ERROR`, `EMPTY_RESPONSE`); `finish_reason: "length"`
  retorna erro controlado de resposta incompleta (não é tratado como sucesso).
- **Sem repetir efeitos colaterais**: o provedor é usado apenas para leitura/geração
  de texto; operações autônomas com efeito colateral só repetem quando a operação
  é declaradamente idempotente e há tentativas restantes.
- **Cache de instância**: `getAiProvider(config)` cacheia o adapter por configuração
  + impressão digital HMAC-SHA-256 da API key, preservando o estado do circuit
  breaker/semáforo entre requisições. A impressão digital usa uma chave HMAC
  aleatória de 32 bytes por processo (o cache é em memória, recriado a cada
  processo), com a API key apenas como mensagem — nunca como hash simples nem em
  texto puro — de modo que vazar a chave do cache não permite recuperar nem testar
  a credencial. `clearAiProviderOverrides()` limpa overrides e o cache (usado em testes).
- **Snapshot sem segredos**: `getAiResilienceSnapshot()` expõe provider, modelo,
  configuração booleana, limites, requisições em andamento/fila e estado dos
  circuitos — nunca a chave.

### Variáveis de ambiente (opcionais; valores padrão entre parênteses)

| Variável | Padrão | Faixa válida | Função |
|---|---|---|---|
| `AI_API_KEY` / `GROQ_API_KEY` | — | — | Credencial do provedor (nunca exposta) |
| `AI_BASE_URL` | endpoint oficial Groq | URL HTTPS sem query/hash, host validado | URL base do provedor |
| `AI_MODEL` / `GROQ_MODEL` | modelo padrão Groq | — | Modelo usado |
| `AI_TIMEOUT_MS` | conforme config | — | Timeout por requisição |
| `AI_MAX_RETRIES` | `2` | 0–5 | Tentativas extras |
| `AI_RETRY_BASE_DELAY_MS` | `150` | 10–5000 | Base do backoff |
| `AI_RETRY_MAX_DELAY_MS` | `max(1000, base)` | base–30000 | Teto do backoff/Retry-After |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | `5` | 1–20 | Falhas para abrir circuito |
| `AI_CIRCUIT_COOLDOWN_MS` | `30000` | 1000–300000 | Cooldown do circuito |
| `AI_MAX_CONCURRENT` | `4` | 1–20 | Concorrência máxima |
| `AI_ALERT_COOLDOWN_MINUTES` | `360` | ≥ 0 | Janela de deduplicação dos alertas internos |
| `AI_COST_INPUT_USD_PER_1M` / `GROQ_COST_INPUT_USD_PER_1M` | — | ≥ 0 | Tarifa de entrada por 1M de tokens |
| `AI_COST_OUTPUT_USD_PER_1M` / `GROQ_COST_OUTPUT_USD_PER_1M` | — | ≥ 0 | Tarifa de saída por 1M de tokens |

Sem tarifas configuradas, o custo estimado permanece `null` (o sistema não inventa preço).
Valores fora da faixa são limitados (clamp) ou substituídos pelo padrão.

## 3. Recuperação de tarefas presas e aprovações vencidas

Executada pelo cron protegido `GET /api/cron/autonomous` (Bearer ou `x-cron-secret`
com `timingSafeEqual`), nesta ordem:

1. `expireOverdueApprovals(now)` — aprovações `PENDING` com `expiresAt <= now` são
   transicionadas condicionalmente para `EXPIRED` (transação): aprovação, etapa
   (`WAITING_APPROVAL` → `EXPIRED`) e tarefa (`WAITING_APPROVAL` → `EXPIRED`).
   Se outra requisição já decidiu (update condicional retorna 0), nada é alterado.
   Evento `approval_expired` é auditado.
2. `recoverStuckOperations(now)` — etapas em `RUNNING` com `startedAt` nulo ou
   anterior a 10 minutos (lock expirado):
   - tarefa já `CANCELLED`/`REJECTED` → etapa vira `CANCELLED` (sem reexecutar);
   - operação **idempotente** com tentativas restantes → volta para `PENDING`
     (`step_lock_recovered`) e a tarefa é retomada por `executeTaskSteps`;
   - operação não idempotente ou sem tentativas → `FAILED` (`step_lock_expired`),
     **sem repetir efeitos colaterais**;
   - tarefas presas em `PENDING`/`PLANNING`/`RUNNING` sem etapa em execução também
     são retomadas (até 10 por execução; etapas até 50; tarefas até 20);
   - responsável inativo → tarefa marcada `FAILED` com mensagem controlada.
   A retomada reutiliza o lock atômico por etapa e o update final condicional,
   portanto nunca sobrescreve tarefa encerrada concorrentemente.
3. `runDueSchedules(now)` — automações vencidas com lock otimista e idempotência
   por janela. `lastError` é persistido redigido (`redactSecrets`, até 300 chars).

Resposta do cron: `{ ok, executedAt, processed, succeeded, failed, skipped,
approvalsExpired, recovery: { requeuedSteps, failedSteps, resumedTasks, skippedTasks } }`.

## 4. Alertas internos e deduplicação atômica

- Implementados em `emitAiHealthAlerts` (`src/lib/ai/core/health.ts`). A emissão
  **não** acontece no `GET /api/ai/health` (que é somente leitura): ela é executada
  pelo cron autenticado `GET /api/cron/autonomous`, protegido por `CRON_SECRET`
  (`Authorization: Bearer` ou `x-cron-secret`, comparação em tempo constante), que
  chama `emitAiHealthAlertsForAllCompanies({ now })` após expirar aprovações,
  recuperar operações presas e rodar automações agendadas. A resposta do cron
  inclui `aiHealthAlerts: { companies, emitted, deduplicated, failed }`.
- **Abrangência do cron:** empresas com o módulo `IA` habilitado (até 500 por
  execução, ordenadas por `id`), avaliadas com `getAiHealthReport` (janela de 30
  dias) e contexto de sistema `system:ai-health-cron`. Falha em uma empresa é
  contabilizada em `failed` e não interrompe as demais nem o cron.
- Canal **exclusivamente interno**: notificações `Notification` criadas na mesma
  transação para membros ativos com papel `PROPRIETARIO` ou `ADMINISTRADOR` da
  empresa (até 20); sem gestor ativo, cria uma notificação da empresa
  (`userId: null`). Nenhum e-mail, WhatsApp ou mensagem externa é enviado
  automaticamente.
- **Deduplicação atômica no PostgreSQL:** por `(companyId, kind)` na tabela
  `AiHealthAlert`, dentro da mesma transação que cria as notificações:
  `INSERT ... ON CONFLICT ("companyId", "kind") DO UPDATE SET "lastEmittedAt" = ...,
  "updatedAt" = ... WHERE "AiHealthAlert"."lastEmittedAt" <= cutoff RETURNING "id"`.
  A janela de cooldown é `AI_ALERT_COOLDOWN_MINUTES` (padrão 360 minutos = 6h).
  Em execuções concorrentes (inclusive entre instâncias serverless), apenas uma
  reivindica o alerta (`RETURNING` retorna a linha); as demais recebem zero linhas
  e são contadas como `deduplicated`. O índice único
  `AiHealthAlert_companyId_kind_key` reforça a unicidade no banco.
- Tipos de alerta: banco indisponível, provedor não configurado, circuit breaker
  aberto, falhas recorrentes do provedor (≥ 5), cota ≥ 90% (ALTA se ≥ 100%),
  locks expirados, aprovações vencidas, falhas em automações agendadas, tarefas
  autônomas com falha, parada de emergência, nenhum agente disponível e taxa de
  erro ≥ 50% (com ≥ 10 requisições).
- Falha ao emitir alerta é registrada com o nome do erro (sem detalhes sensíveis)
  e nunca derruba o cron nem impede os demais alertas.

## 5. "Saúde da IA" (dashboard e endpoint)

- **Endpoint:** `GET /api/ai/health?days=1..90` (padrão 30).
  - Exige sessão autenticada (`requireAiApiSession`) e papel de gestor
    (`isManager`: `PROPRIETARIO`/`ADMINISTRADOR`). Funcionário recebe `403`.
  - Resposta `no-store`; não contém chaves, prompts ou conteúdo de mensagens.
  - **Somente leitura:** calcula o relatório sem criar notificações nem alterar
    `AiHealthAlert`; a emissão de alertas ocorre exclusivamente no cron
    `/api/cron/autonomous`.
- **UI:** aba "Saúde da IA" em `/operacoes-autonomas` (visível apenas para gestores),
  carregada no servidor por `getAiHealthReport`. Mostra status geral, componentes,
  métricas, alertas, resiliência e erros recentes.
- **Status geral:** `INDISPONIVEL` se banco falhar, provedor não configurado ou
  circuit breaker aberto; `DEGRADADO` para falhas recorrentes do provedor, cota
  ≥ 90%, locks expirados, scheduler falhando, parada de emergência, política
  desativada, tarefas com falha ou agentes indisponíveis; caso contrário
  `OPERACIONAL`.
- **Componentes:** banco de dados, provedor de IA (inclui estado do circuito e
  `retryAfterSeconds`), agentes (total/ativos/disponíveis para o contexto),
  operações autônomas e scheduler.
- O relatório é sempre calculado para `ctx.companyId` da sessão (isolamento multi-tenant).

## 6. Limites, paginação e performance

- Listadores do engine retornam `{ items, pagination: { limit, offset, hasMore, nextOffset } }`.
- Endpoints aceitam `?limit=&offset=` com tetos:

| Endpoint | Padrão | Máximo |
|---|---|---|
| `GET /api/ai/autonomous/tasks` | 25 | 50 |
| `GET /api/ai/autonomous/approvals` | 40 | 100 |
| `GET /api/ai/autonomous/schedules` | 30 | 100 |
| `GET /api/ai/autonomous/audit` | 50 | 100 |

- Ordenação determinística (`createdAt desc, id desc`) e consulta `take(limit+1)`
  para calcular `hasMore` sem `count` adicional.
- Consultas de recuperação, cron e métricas usam `take`/limites explícitos;
  `recentErrors` e erros por agente são limitados na agregação.
- Métricas agregadas no banco (groupBy/`$queryRaw` com `companyId`), evitando N+1.
- Respostas de endpoints de IA usam `cache-control: no-store`.

## 7. Autonomia, aprovações e segurança

- Operações destrutivas, financeiras, de privilégio, SQL/código e cross-tenant
  continuam bloqueadas estruturalmente (`isForbiddenAutonomousOperation`).
- Aprovações: perfis efetivos = interseção `requiredRoles ∩ policy.approverRoles`.
  Sem interseção, a criação da aprovação falha fechada
  (`APPROVER_ROLES_UNCONFIGURED`) e, no engine, a etapa falha com orientação de
  configuração — **não há fallback ampliativo** para `PROPRIETARIO/ADMINISTRADOR`.
- `parametersHash` SHA-256 é revalidado no momento da aprovação/execução.
- Identidade e empresa vêm sempre da sessão autenticada; ferramentas e operações
  usam `z.strictObject` sem aceitar `companyId`.
- Nenhum fallback pago para outro provedor de IA foi habilitado; o único provedor
  é o configurado (Groq).
- Operações financeiras/campanhas reais não são executadas em testes.

## 8. Diagnóstico rápido

| Sintoma | Onde olhar | Ação |
|---|---|---|
| Usuários recebem "muitas solicitações" | `providerFailures.rateLimited`, `resilience.circuits` | Verificar cota do provedor; aguardar cooldown; ajustar `AI_MAX_CONCURRENT` se necessário |
| Circuito aberto | `components.provider` / `retryAfterSeconds` | Verificar status do provedor (5xx/429); aguardar cooldown (padrão 30s) |
| Custo exibido como "Não configurado" | `estimatedCost.configured = false` | Configurar tarifas por 1M de tokens no ambiente, se desejado |
| Tarefas presas | `scheduler.staleLocks`, `recovery` no cron | Confirmar que o cron está sendo chamado; rodar/observar próxima execução; locks expiram em 10 min |
| Aprovações vencidas acumulando | `overdueApprovals` | Cron expira automaticamente; verificar agendamento do cron |
| Alertas duplicados ou ausentes | `AI_ALERT_COOLDOWN_MINUTES`, campo `aiHealthAlerts` do cron | Ajustar janela; a dedupe é atômica por `(companyId, kind)` em `AiHealthAlert` |
| Erro de configuração de aprovadores | auditoria/etapa FAILED com mensagem de perfis | Ajustar `approverRoles` na política para coincidir com perfis exigidos |

Logs da aplicação nunca devem incluir chaves, tokens ou corpo de requisições.

## 9. Rollback

- **Migration aditiva:** `20261217100000_ai_health_alert_dedupe` cria apenas a
  tabela `AiHealthAlert` (com dois índices e uma FK) e não altera tabelas
  existentes. Em rollback de código, **manter a tabela e o registro em
  `_prisma_migrations`** (não executar `DROP`, reset ou edição manual de
  `_prisma_migrations`); o código anterior simplesmente deixa de usá-la, sem dados
  órfãos ou impacto nas notificações já criadas. Não há rollback destrutivo
  recomendado como procedimento padrão.
- Rollback de código: reverter o merge/PR da branch
  `feature/manage-one-production-reliability` (ou `git revert` do commit) e
  redeployar. As mudanças de código são aditivas em tipos/rotas.
- Rollback de configuração: variáveis novas têm valores padrão seguros; removê-las
  restaura o comportamento padrão (retries=2, circuit breaker 5/30s, concorrência=4,
  alertas a cada 6h).
- Cache de provedor/circuit breaker é em memória por instância (recriado em novo
  deploy/processo), sem estado persistido a limpar.

## 10. Checklist de validação em Production (somente após autorização explícita)

> **Não executar sem autorização explícita.** Production não foi acessada nesta
> etapa. As operações abaixo são somente leitura e não modificam dados reais.

Pré-condições:
- [ ] PR aprovado e CI verde (typecheck, lint, testes, Prisma validate, build).
- [ ] Preview Vercel validado no escopo correto, sem `--prod`.
- [ ] Backup/rotina de recuperação do Neon conferido (sem executar alterações).
- [ ] Confirmar que a migration `20261217100000_ai_health_alert_dedupe` está
      aplicada (`prisma migrate status`) e que o schema confere com o `schema.prisma`.
- [ ] Confirmar variáveis de ambiente da Vercel sem imprimir valores (apenas presença).

Validação read-only (com sessão de gestor de empresa autorizada):
- [ ] `GET /api/ai/status` retorna 200, `no-store`, sem chaves/segredos; `resilience`
      presente apenas para gestor.
- [ ] `GET /api/ai/health?days=7` retorna 200, `no-store`, status coerente
      (Operacional/Degradado/Indisponível) e sem dados sensíveis.
- [ ] Sessão de funcionário em `/api/ai/health` retorna 403.
- [ ] Aba "Saúde da IA" em `/operacoes-autonomas` renderiza para gestor e não
      aparece para funcionário.
- [ ] `GET /api/cron/autonomous` sem segredo retorna 401/503 (não executar com
      segredo em Production sem autorização explícita).
- [ ] Verificar logs da Vercel sem mensagens de erro inesperadas após deploy.
- [ ] Monitorar métricas de requisições, latência p95, erros e falhas do provedor
      por um período curto de observação.

Critérios de aceite: nenhuma alteração de dados, nenhum segredo exposto, nenhum
erro 5xx novo atribuível à Etapa 4, cron/recuperação sem intervenção manual.

## 11. Migration da Etapa 4 — `20261217100000_ai_health_alert_dedupe`

Arquivo: `prisma/migrations/20261217100000_ai_health_alert_dedupe/migration.sql`.
Aditiva: cria apenas a tabela de controle e seus índices/constraint, sem alterar
tabelas existentes.

Tabela criada `AiHealthAlert`:

| Coluna | Tipo | Restrição |
|---|---|---|
| `id` | `TEXT` | PK (`AiHealthAlert_pkey`) |
| `companyId` | `TEXT` | NOT NULL; FK → `Company(id)` `ON DELETE CASCADE ON UPDATE CASCADE` (`AiHealthAlert_companyId_fkey`) |
| `kind` | `TEXT` | NOT NULL; tipo do alerta (chave de dedupe junto com a empresa) |
| `lastEmittedAt` | `TIMESTAMP(3)` | NOT NULL; última emissão do alerta |
| `createdAt` | `TIMESTAMP(3)` | NOT NULL, `DEFAULT CURRENT_TIMESTAMP` |
| `updatedAt` | `TIMESTAMP(3)` | NOT NULL |

Índices e restrições:

- `AiHealthAlert_companyId_kind_key` — **UNIQUE** em `("companyId", "kind")`:
  garante no máximo uma linha de controle por empresa e tipo de alerta; é a base
  do `ON CONFLICT ("companyId", "kind")`.
- `AiHealthAlert_companyId_lastEmittedAt_idx` — índice em
  `("companyId", "lastEmittedAt")` para consultas por empresa/janela.
- `AiHealthAlert_companyId_fkey` — FK para `Company(id)` com `ON DELETE CASCADE`
  (remoção da empresa elimina seus controles de alerta) e `ON UPDATE CASCADE`.

**Finalidade:** controlar a última emissão por `(companyId, kind)` para que
execuções repetidas ou concorrentes do cron (inclusive entre instâncias
serverless) não gerem notificações duplicadas dentro da janela de cooldown
(`AI_ALERT_COOLDOWN_MINUTES`, padrão 360 minutos). A proteção é atômica no
PostgreSQL: o `INSERT ... ON CONFLICT DO UPDATE ... WHERE lastEmittedAt <= cutoff
RETURNING id` é executado na mesma transação que cria as `Notification`; somente
a execução que reivindica a linha emite notificações, e as concorrentes retornam
zero linhas (contadas em `deduplicated`).

**Modelo Prisma:** `AiHealthAlert` em `prisma/schema.prisma` (relação
`Company.aiHealthAlerts`, `@@unique([companyId, kind])` e
`@@index([companyId, lastEmittedAt])`).

**Cobertura de testes:**

- `tests/ai-health-alert-postgres.test.ts` — aplica as migrations em PGlite
  (PostgreSQL em WASM) e valida a deduplicação real: apenas uma de duas
  reivindicações simultâneas vence, a janela de cooldown é respeitada, o índice
  único bloqueia duplicata direta e empresas diferentes não compartilham alertas.
- `tests/tenant-integrity-migrations.test.ts` — contrato da migration no conjunto
  de integridade multi-tenant.
- `tests/ai-health-and-cron-routes.test.ts` e
  `tests/ai-production-reliability.test.ts` — comportamento de `GET /api/ai/health`
  (somente leitura, gestor/403/401, `no-store`) e do cron (`aiHealthAlerts`,
  falha isolada por empresa).
