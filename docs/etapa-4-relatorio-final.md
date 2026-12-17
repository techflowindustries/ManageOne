# Etapa 4 — Relatório final (Production Validation & Reliability)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-production-reliability` (a partir de `origin/main` — `c04cac5`)
- **Base:** Etapas 1–3 já integradas à `main` (Intelligence Core, 12 Agentes Especializados, Operações Autônomas)
- **Escopo:** auditoria, segurança, resiliência, recuperação, observabilidade, saúde da IA, alertas, testes e documentação — sem recriar funcionalidades e sem alterar Production, credenciais ou Mercado Pago.
- **Documentação técnica:** [`docs/ETAPA-4-CONFIABILIDADE-IA.md`](./ETAPA-4-CONFIABILIDADE-IA.md)
- **Auditoria inicial:** [`docs/etapa-4-auditoria-inicial.md`](./etapa-4-auditoria-inicial.md)

## 1. Diagnóstico inicial

A auditoria (subetapa A, registrada antes de qualquer alteração de código) confirmou
que multi-tenant, bloqueio de operações proibidas, aprovações com hash, cron
protegido e validação anti-SSRF do provedor já estavam corretos. Os pontos fracos
estavam em resiliência do provedor, recuperação de execuções presas, observabilidade
operacional, paginação e alguns detalhes de corrida/autorização.

## 2. Vulnerabilidades e fragilidades encontradas (A1–A8)

| # | Severidade | Achado |
|---|---|---|
| A1 | Alta (disponibilidade) | Sem retry/backoff, circuit breaker ou limite de concorrência no provedor; JSON inválido tratado como falha genérica; `finish_reason: length` tratado como sucesso |
| A2 | Alta (recuperação) | Sem recuperação de etapas/tarefas presas em `RUNNING`/`PLANNING`; aprovações vencidas não eram expiradas sistematicamente; `lastError` podia conter mensagem bruta |
| A3 | Média (corrida) | Update final da tarefa sobrescrevia `CANCELLED`/`REJECTED` em cancelamento concorrente |
| A4 | Média (autorização) | Fallback ampliativo para `PROPRIETARIO/ADMINISTRADOR` quando a interseção de perfis aprovadores era vazia |
| A5 | Média (observabilidade) | Sem p95, erros por agente/endpoint, custos, cotas, execuções autônomas, dashboard de saúde ou alertas |
| A6 | Média (limites) | Listagens sem paginação/offset consistentes com teto explícito |
| A7 | Baixa/Média (dados sensíveis) | Metadados de `AiUsageLog` sem sanitização estrutural; bloqueios por cota não registrados |
| A8 | Baixa | Sem endpoint autenticado de saúde da IA restrito a gestores |

## 3. Correções aplicadas

- **Provedor (A1):** timeout configurável, retry com backoff exponencial + jitter e
  teto, respeito a `Retry-After`, circuit breaker por modelo com cooldown e
  half-open, semáforo de concorrência, parsing seguro, mensagens controladas e
  snapshot sem segredos. 4xx definitivos não repetem.
- **Recuperação (A2):** `recoverStuckOperations` e `expireOverdueApprovals`
  integrados ao cron protegido, executados antes de `runDueSchedules`; retry apenas
  de operações idempotentes com tentativas restantes; operações não idempotentes
  falham sem reexecução; `lastError` redigido.
- **Corrida (A3):** update final condicional (`updateMany` com `status notIn
  [COMPLETED, CANCELLED, REJECTED]`), respeitando o estado persistido.
- **Autorização (A4):** interseção efetiva `requiredRoles ∩ approverRoles`; sem
  interseção a criação falha fechada (`APPROVER_ROLES_UNCONFIGURED`) e a etapa
  falha com orientação de configuração.
- **Observabilidade/saúde (A5, A8):** métricas estendidas e sanitizadas,
  `getAiHealthReport`, endpoint `/api/ai/health` (gestores), aba "Saúde da IA" e
  alertas internos deduplicados.
- **Limites (A6):** paginação `{ items, pagination }` nos listadores e endpoints.
- **Dados sensíveis (A7):** `sanitizeObservabilityMetadata`, redação de erros,
  `QUOTA_EXCEEDED` registrado como `BLOCKED`, `endpoint` nos eventos.

## 4. Arquivos criados

- `src/lib/ai/core/health.ts` — relatório de saúde e alertas internos.
- `src/app/api/ai/health/route.ts` — endpoint autenticado restrito a gestores.
- `tests/ai-provider-resilience.test.ts` — 9 testes de resiliência do provedor.
- `tests/ai-production-reliability.test.ts` — 13 testes de recuperação, paginação, observabilidade, saúde e alertas.
- `tests/ai-health-and-cron-routes.test.ts` — 7 testes de rota de saúde e cron.
- `docs/etapa-4-auditoria-inicial.md`, `docs/ETAPA-4-CONFIABILIDADE-IA.md`, `docs/etapa-4-relatorio-final.md`.

## 5. Arquivos modificados

- `src/lib/ai/core/types.ts`, `config.ts`, `provider.ts`, `observability.ts`, `orchestrator.ts`, `index.ts`
- `src/lib/ai/autonomous/engine.ts`, `approvals.ts`
- `src/app/api/ai/status/route.ts`, `src/app/api/cron/autonomous/route.ts`
- `src/app/api/ai/autonomous/tasks/route.ts`, `approvals/route.ts`, `schedules/route.ts`, `audit/route.ts`
- `src/app/(app)/operacoes-autonomas/page.tsx`, `autonomous-hub-client.tsx`
- `tests/ai-autonomous-operations.test.ts`
- `.github/workflows/preview-quality-checks.yml` (adicionado passo de build)

## 6. Novas funcionalidades de confiabilidade

- Resiliência Groq configurável por ambiente (ver tabela de variáveis na doc técnica).
- Recuperação automática de tarefas/etapas presas e expiração de aprovações vencidas.
- Métricas centralizadas: requisições, sucesso/falha, latência média/p95, erros por
  agente/endpoint, tokens, custo estimado (quando tarifas configuradas), cotas,
  execuções autônomas, tarefas, aprovações e falhas de scheduler/Groq.
- Dashboard administrativo "Saúde da IA" com status Operacional/Degradado/Indisponível,
  componentes, resiliência, erros recentes e alertas, restrito a gestores.
- Alertas internos deduplicados a administradores (sem canais externos automáticos).
- Paginação padrão com limites explícitos em endpoints autônomos.
- CI passa a validar também o build de produção.

## 7. Segurança e isolamento multi-tenant

- `companyId`/`userId` sempre da sessão autenticada; nenhum endpoint aceita empresa
  do cliente.
- `/api/ai/health` e `/api/ai/status` (campo `resilience`) restritos a gestores.
- Respostas `no-store`; nenhum segredo, chave, prompt ou conteúdo de mensagem nas
  métricas/saúde/snapshot.
- Operações destrutivas/financeiras/privilegiadas continuam bloqueadas; nenhum
  fallback pago para outro provedor de IA foi habilitado.
- Testes não executam operações financeiras/campanhas reais.

## 8. Testes e resultados (local/CI)

- **Suíte completa:** `npm test` → **50 arquivos, 665 testes passando** (eram 47/630;
  +35 testes novos, nenhum removido).
- **Novos testes:** resiliência Groq (9), recuperação/paginação/observabilidade/
  saúde/alertas (13), rotas `/api/ai/health` e cron (7) — estes incluem deduplicação,
  fail-closed de perfis, corrida de cancelamento, sanitização, custos, status
  DEGRADADO/INDISPONÍVEL, permissões 401/403/200, `no-store` e ordem do cron.
- **Suíte existente:** cobre 12 agentes, ferramentas, permissões, multi-tenant,
  prompt injection, rate limiting, cotas, aprovações, idempotência, scheduler.

## 9. Validações de build e estáticas (local)

| Verificação | Resultado |
|---|---|
| `npm run typecheck` | Passou |
| `npm run lint` | Passou (0 erros, 0 avisos) |
| `npx prisma validate` | Schema válido |
| `npx prisma generate` | Client gerado |
| `npm run build` | Passou |

## 10. Preview Vercel

- Deploy de Preview (escopo `menu-flow1`, **sem `--prod`**):
  `https://manageone-qq2mvpb5r-menu-flow1.vercel.app`
- Deploy concluído com sucesso. A URL está sob Deployment Protection da Vercel
  (redireciona para login da Vercel sem sessão autorizada), portanto a validação
  visual autenticada da aba "Saúde da IA" no Preview depende de login no navegador
  do proprietário.
- Production **não** foi alterada.

## 11. Migrations

- **Nenhuma migration criada ou alterada** nesta etapa. Nenhum reset/DROP/TRUNCATE.
  O schema Prisma permaneceu inalterado e válido; todas as consultas usam tabelas e
  índices já existentes.

## 12. Ambientes testados e limites

- **Local:** suíte unitária/integração com mocks, typecheck, lint, prisma validate/generate e build — todos aprovados.
- **PostgreSQL isolado:** não houve migration nova; o workflow de CI mantém
  PostgreSQL 16 descartável com `prisma migrate deploy` e testes de regressão.
  A execução real do workflow com Neon sandbox continuou bloqueada pelo portão
  `scripts/sandbox-db-check.mjs` (secret aponta para banco com dados reais — exit 3).
- **Preview Vercel:** deploy concluído; protegido por Deployment Protection.
- **Production:** nenhuma operação executada, nenhum dado alterado, nenhuma
  credencial/variável modificada. Checklist somente leitura documentado na seção 10
  da doc técnica.

## 13. Riscos residuais e pendências

- Validação autenticada do Preview e o checklist read-only de Production dependem
  de autorização/login explícitos.
- O teste de integração real contra Neon em branch isolada segue bloqueado pelo
  portão de segurança do banco (dados reais); requer banco de teste dedicado.
- Custos estimados permanecem `null` até que tarifas por 1M de tokens sejam
  configuradas no ambiente (decisão intencional: não inventar preço).
- O cron da Vercel continua sendo o único acionador da recuperação/expiração; se o
  cron for desabilitado, locks só são reconciliados na próxima execução.
- Circuit breaker/semáforo são em memória por instância (serverless), não
  compartilhados entre réplicas — comportamento aceitável e documentado.

## 14. Recomendações

- Promover para Production somente após revisão do PR e autorização explícita.
- Configurar as tarifas de custo no ambiente se o custo estimado for desejado.
- Validar o Preview autenticado com um usuário gestor de empresa de teste.
- Monitorar `providerFailures`, circuit breaker, `staleLocks` e `failedSchedules`
  nas primeiras 24h após eventual deploy.
- Manter o cron autônomo ativo no agendamento da Vercel.

## 15. Estado da branch e critérios de conclusão

- Branch `feature/manage-one-production-reliability` com commits próprios; PR
  aberto para revisão **sem merge**. `main` não foi alterada e `scripts/unlock-account.ts`
  permanece fora dos commits.
- Critérios atendidos: auditoria documentada; achados A1–A8 corrigidos; 12 agentes e
  operações autônomas cobertos pela suíte; multi-tenant comprovado por testes;
  Groq robusto; observabilidade, saúde e alertas funcionais/testados; recuperação
  validada; 665 testes, typecheck, lint, prisma e build aprovados; Preview Vercel
  publicado; documentação atualizada; sem migrations e sem regressões.

### Correção pós-revisão — CodeQL (`js/insufficient-password-hash`)

- **Arquivo:** `src/lib/ai/core/provider.ts` (alerta na antiga linha 488, `createHash("sha256")` sobre a API key).
- **Solução:** a impressão digital usada na chave do cache passou a ser
  HMAC-SHA-256 (`createHmac`) com chave aleatória de 32 bytes por processo
  (`randomBytes`), contexto/domínio fixo e a API key apenas como mensagem. O cache
  é em memória por processo, então a chave HMAC não precisa ser persistida;
  vazar a chave do cache não permite recuperar nem testar a credencial.
  `clearAiProviderOverrides()` continua limpando overrides e cache.
- **Testes:** `tests/ai-provider-resilience.test.ts` ganhou casos para troca de
  API key, ausência da chave em cache key/fingerprint, formato hex de 64
  caracteres, snapshot sem segredo e limpeza do cache.

### Correção pós-revisão — sondagem única em half-open

- **Problema:** após o cooldown do circuit breaker, requisições concorrentes
  poderiam entrar simultaneamente em `half-open` e todas chamar o provedor.
- **Correção:** `checkCircuit` concede a sondagem a uma única chamada
  (`probeInFlight`); as demais recebem `PROVIDER_UNAVAILABLE` com
  `retryAfterSeconds: 1` sem tocar no provedor. `finishProbe()` é chamado no
  `finally` de `complete()` (e quando o semáforo não é obtido), cobrindo retornos
  antecipados (4xx, `finish_reason: length`, `EMPTY_RESPONSE`) e impedindo que o
  circuito fique preso em half-open.
- **Testes:** 2 novos casos em `tests/ai-provider-resilience.test.ts` (sondagem
  concorrente única; caminhos terminais liberam o probe). Total: **665 testes**.
- **Estado do alerta CodeQL:** confirmado **fixed** pelo GitHub (0 alertas abertos
  no PR #50).
