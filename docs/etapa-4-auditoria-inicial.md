# Etapa 4 — Auditoria inicial (Production Validation & Reliability)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-production-reliability` (criada a partir de `origin/main` — `c04cac5`)
- **Escopo:** infraestrutura de IA das Etapas 1–3 já integrada à `main` (Intelligence Core, 12 Agentes Especializados, Operações Autônomas, endpoints `/api/ai/*`, cron autônomo, schema Prisma, CI/CD).
- **Regra desta etapa:** nenhuma alteração em Production, sem commits na `main`, sem credenciais/segredos, sem migrations destrutivas. O relatório abaixo foi produzido **antes** de qualquer alteração de código.

## 1. O que já estava correto e foi confirmado

- **Multi-tenant:** `companyId` e `userId` vêm exclusivamente da sessão (`requireAiApiSession` / `aiContextFromSession`); ferramentas e operações autônomas usam `z.strictObject` e não aceitam `companyId`; conversas são isoladas por empresa + usuário; auditoria autônoma bloqueia vínculos cruzados por FKs compostas.
- **Segurança de conteúdo:** `evaluateUserRequest` bloqueia prompt injection, cross-tenant, segredos, SQL/código e operações financeiras proibidas antes de qualquer chamada ao provedor; `guardModelOutput` protege a saída; dados de ferramentas são envolvidos em `<untrusted_tool_data>`; segredos são redigidos em logs/auditoria.
- **Operações autônomas:** operações destrutivas/financeiras/privilegiadas bloqueadas estruturalmente (`isForbiddenAutonomousOperation`, `OperationRegistry`, `BLOCKED_OPERATIONS`); aprovação transacional com hash SHA-256 e índice único parcial; recorrência mensal ancorada com timezone IANA/DST; auditoria append-only (trigger).
- **Endpoints:** autenticação/autorização em todos os `/api/ai/*`; validação Zod estrita; respostas `no-store`; cron protegido por `CRON_SECRET` com `timingSafeEqual`.
- **Configuração Groq:** validação anti-SSRF da URL base, hostname exato `api.groq.com`, chave nunca exposta em configuração pública.

## 2. Achados e classificação

| # | Severidade | Achado | Impacto | Remediação prevista |
|---|---|---|---|---|
| A1 | Alta (disponibilidade) | `GroqProviderAdapter.complete` não implementa retry com backoff exponencial + jitter, circuit breaker nem limite de concorrência; `response.json()` lança em JSON inválido e cai no `catch` genérico como indisponibilidade; `finish_reason: "length"` (resposta incompleta) é tratado como sucesso. | Picos de 429/5xx/timeout propagam falha imediata ao usuário; risco de tempestade de retentativas e sobrecarga; diagnóstico impreciso. | C: adapter resiliente com retries limitados (respeitando `Retry-After`), backoff+jitter, circuit breaker, semáforo de concorrência, parsing seguro, mensagens controladas e snapshot de estado para saúde. |
| A2 | Alta (recuperação) | Não existe rotina de recuperação para etapas/tarefas presas em `RUNNING`/`PLANNING` após crash/timeout, nem expiração sistemática de aprovações vencidas; lock de agendamento só é reclamado quando o cron roda novamente e erros podem conter mensagem bruta. | Tarefas podem ficar eternamente presas, contando contra o limite de concorrência e sem alerta. | C: `recoverStuckOperations` (expiração de lock por `startedAt`/`lockedAt`, retry somente de operações idempotentes com tentativas restantes, reconciliação de tarefas), `expireOverdueApprovals` e execução no cron protegido. |
| A3 | Média (corrida) | `executeTaskSteps` atualiza o status final da tarefa sem condição de estado; um cancelamento concorrente durante a execução podia ser sobrescrito por `COMPLETED`/`FAILED`. | Estado inconsistente/auditoria divergente. | B: update final condicional (não sobrescreve `CANCELLED`/`REJECTED`), retorno do status real. |
| A4 | Média (autorização) | Em `createApprovalRequest`, quando a interseção `requiredRoles ∩ policy.approverRoles` é vazia, havia fallback para `PROPRIETARIO/ADMINISTRADOR`. | Aprovação podia exigir perfis divergentes da política da empresa. | B: armazenar apenas a interseção efetiva (sem fallback ampliativo) e validar no ato da aprovação. |
| A5 | Média (observabilidade) | `getCompanyAiMetrics` não calcula p95, erros por agente/endpoint, custo estimado, cotas, execuções autônomas, tarefas, aprovações, falhas de scheduler/Groq; não existe dashboard administrativo "Saúde da IA" nem alertas internos. | Sem visão operacional preventiva; falhas detectadas apenas por reclamação. | D/E/F: métricas estendidas com metadados sanitizados; relatório de saúde com status Operacional/Degradado/Indisponível; página/endpoint restritos a gestores; alertas internos deduplicados para administradores. |
| A6 | Média (performance/limites) | Listagens de tarefas, aprovações, agendamentos, auditoria e conversas não possuem paginação consistente por `offset`/`limit` com teto explícito; `listApprovals`/`listSchedules` usam limites fixos. | Risco de consultas/histórico ilimitados e dificuldade de escalar a UI. | B: paginação com limites máximos e `hasMore`/`nextOffset` nos endpoints e listadores. |
| A7 | Baixa/Média (dados sensíveis) | `recordAiUsageLog` grava `metadata` sem sanitização estrutural de chaves/valores; `runDueSchedules` grava `lastError` com mensagem bruta; bloqueios por cota não geram registro de observabilidade. | Vazamento acidental de segredo em log; lacunas nas métricas. | B/D: sanitização de metadados (redação + limites), redação de `lastError`, registro de `QUOTA_EXCEEDED` como `BLOCKED`. |
| A8 | Baixa (superfície) | `/api/health` é público e verifica apenas banco; não existe endpoint autenticado de saúde da IA com permissões. | Falta de diagnóstico operacional seguro para gestores. | E: `/api/ai/health` autenticado e restrito a gestores, sem segredos; `/api/health` permanece mínimo. |

## 3. Ambientes e limites desta validação

- **Local/CI:** testes unitários e de integração com mocks + PostgreSQL real descartável (PGlite e PostgreSQL 18.7 em WSL quando disponível).
- **Neon sandbox via workflow:** permanece bloqueado pelo portão de segurança (`scripts/sandbox-db-check.mjs`) porque o banco acessado pelo secret contém dados de empresas reais.
- **Production:** nenhuma operação será executada sem autorização explícita; checklist será apenas documentado.
- **OpenAI/outros provedores:** nenhum fallback pago será habilitado; somente o provedor configurado (Groq).
