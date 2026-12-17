# Etapa 7 — Auditoria inicial (BI, previsões, copiloto, construtor de automações e relatórios inteligentes)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-intelligence-bi` (criada a partir de `feature/manage-one-whatsapp-attendance`, Etapa 6; não de `main`)
- **Escopo:** relatórios operacionais, insights determinísticos, BI, previsões, copiloto, automações, cron protegido, permissões, auditoria, UI e navegação existentes.
- **Regra desta etapa:** nenhuma alteração em Production, nenhum commit na `main`, sem credenciais/segredos, sem migrations destrutivas, sem dados fictícios ou botões vazios, sem LLM nas previsões/narrativa. Este documento consolida a auditoria feita **antes** de qualquer alteração de código.

## 1. O que já existia e foi reutilizado

- **Relatórios operacionais:** `/relatorios` e `getOperationalReport(companyId, range, { includeFinance, includeCrm })` em `src/lib/services/reports.ts`, com `resolveRange` em `src/lib/report-range.ts` (presets `mes`, `30`, `90`, `ano`, fuso `America/Sao_Paulo`). Já calculava receita concluída, ticket médio, taxa de faltas, orçamentos aprovados, novos clientes, ordens concluídas, Financeiro (recebido/pago) e CRM (ganhas).
- **Insights determinísticos:** `analyzeCompany(companyId)` em `src/lib/services/insights.ts` — sem LLM, com `staleQuotes`, `staleQuoteValueCents`, `lowStock`, `openOrders`, `overdueOrders`, `inactiveCustomers`, `noShowLast30` e `pendingReminders`.
- **Série mensal:** `monthKey()` em `src/lib/format.ts` e consultas `$queryRaw` parametrizadas com `AT TIME ZONE 'America/Sao_Paulo'` no padrão de `reports.ts`.
- **Automação persistente e cron:** `GET /api/cron/autonomous` protegido por `CRON_SECRET` (Bearer ou `x-cron-secret` com `timingSafeEqual`), chamando `expireOverdueApprovals`, `recoverStuckOperations` e `runDueSchedules` do motor autônomo da Etapa 3; `vercel.json` já agenda esse cron.
- **Ações internas prontas:** `notifyCompany` (notificação para a empresa) e `upsertReminder` (lembrete idempotente por `sourceKey`) em `src/lib/services/notifications.ts`.
- **Permissões e auditoria:** `requireModule`, `requireManager`, `canAccessModule`, `isManager`, `audit` append-only; `companyId`/`userId` sempre da sessão.
- **Módulos e UI:** `ModuleKey` com 12 chaves (`RELATORIOS`, `IA`, `FINANCEIRO`, `CRM` entre elas), `labels.ts` com rótulos/tons, `navigation.ts`, `app-shell.tsx`, `robots.ts`; componentes `PageHeader`, `StatTile`, `Card`, `Badge`, `EmptyState`, `Table`, `Field/Input/Select/Textarea`, `ActionFeedback` e o padrão `useActionState` das telas das Etapas 5/6.
- **Multi-tenant no banco:** padrão consolidado de `@@unique([companyId, id])`, FKs compostas `(companyId, id)` e FKs de membership `(companyId, userId)`.

## 2. Lacunas encontradas e classificação

| # | Severidade | Achado | Impacto | Remediação prevista |
|---|---|---|---|---|
| B1 | Alta (escopo) | Não existe série histórica mensal de receita nem previsão de receita. `/relatorios` só mostra o período atual. | Gestor sem visão de tendência para planejar. | `fillMonthlyHistory` (6 meses, meses sem movimento = zero) + `forecastRevenue` (regressão linear determinística, horizonte 3 meses, com tendência, R² e confiança). |
| B2 | Alta (escopo) | Não há BI consolidado (receita, Financeiro, CRM, estoque, ordens, orçamentos e clientes em uma única tela). | Decisão fragmentada entre telas. | Serviço `getBiSnapshot(companyId, preset, { includeFinance, includeCrm })` reutilizando relatórios e insights existentes; módulos opcionais só são consultados quando liberados. |
| B3 | Alta (escopo) | Não existe copiloto de decisões nem narrativa determinística do período. | Insights sem priorização nem explicação em linguagem natural. | `buildBiCopilot` e `buildBiNarrative` puros, derivados dos números reais (sem LLM, sem alucinação). |
| B4 | Alta (escopo) | Não é possível salvar relatórios inteligentes com snapshot do período. | Perda do histórico de análise e da narrativa. | Modelo `BiReport` (snapshot JSON, destaques, narrativa, período e criador) + tela e actions de salvar/remover; FKs de membership impedem criador de outra empresa. |
| B5 | Alta (escopo) | Não existe construtor de automações baseado em indicadores reais. | Alertas dependem de verificação manual. | Modelos `BiAutomationRule` (métrica/operador/limite/ação/cooldown/prioridade) e `BiAutomationRun` (histórico); 6 métricas reais; ações internas apenas (`CRIAR_LEMBRETE`/`ENVIAR_NOTIFICACAO`). |
| B6 | Alta (concorrência) | Automopenas executadas a cada chamada do cron poderiam duplicar lembretes/notificações em execuções paralelas. | Ruído para a equipe e histórico duplicado. | Cooldown por `lastTriggeredAt` + trava otimista com `updateMany` condicional; lembrete com `sourceKey` por regra/instante; histórico em `BiAutomationRun`. |
| B7 | Alta (integridade) | Novas tabelas sem chaves compostas/FKs de membership permitiriam relatório/regra de criador de outra empresa e disparo apontando regra de outra empresa. | Vazamento entre empresas. | `@@unique([companyId, id])` nas 3 tabelas, FKs compostas `(companyId, id)` e FKs de membership `(companyId, createdById)`; migration aditiva. |
| B8 | Média (permissões) | Sem nova `ModuleKey`, a tela e as actions precisam decidir o módulo de acesso e quem pode salvar/automatizar. | Funcionário poderia criar relatórios/automações ou acessar dados de módulo desligado. | Página exige `requireModule("RELATORIOS")`; salvar/remover relatórios e criar/pausar/remover automações exigem `isManager` no servidor; Financeiro/CRM só entram no snapshot se `canAccessModule` liberar. |
| B9 | Média (observabilidade) | Disparos de automação sem auditoria dificultariam rastrear quem criou a regra e o que disparou. | Falta de trilha de auditoria. | `audit()` registra `bi.report_created/_deleted`, `bi.automation_created/_toggled/_deleted` e `bi.automation_triggered` apenas com metadados (métrica, operador, limite, valor, ação, resultado) — nunca a mensagem da regra. |
| B10 | Baixa (testes/UI) | Nenhum teste para analytics, snapshot, automações, permissões das actions e contrato SQL; rota não bloqueada no `robots.ts`. | Regressões de cálculo/isolamento passariam despercebidas. | Testes puros de analytics/validação, serviço/automações, actions e migration; rota `/inteligencia` na navegação, ícone, título e `robots.ts`. |

## 3. Decisões de permissão e escopo

- **Página `/inteligencia`:** `requireModule("RELATORIOS")`; navegação usa o mesmo módulo.
- **Salvar/remover relatórios inteligentes e criar/pausar/remover automações:** restritos a `isManager` (proprietário/administrador) no servidor.
- **Financeiro e CRM no BI:** incluídos apenas quando `canAccessModule(membership, "FINANCEIRO")` / `"CRM"` — empresa com módulo desligado ou funcionário sem liberação não consulta esses dados.
- **Ações das automações:** somente internas (lembrete na central ou notificação para a equipe); nunca envio externo, WhatsApp, e-mail ou movimentação financeira.
- **Cron:** continua protegido por `CRON_SECRET`; a avaliação das automações de BI ocorre após `runDueSchedules` e o resultado é exposto em `biAutomations`.

## 4. Ambientes e limites desta validação

- **Local/CI:** testes com mocks estritos; PostgreSQL 18.7 isolado em WSL (`manageone_staging`) para aplicar a migration e confirmar constraints.
- **Neon sandbox via workflow:** continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com empresas reais — exit 3).
- **Preview Vercel:** somente sem `--prod`; validação autenticada depende de login do proprietário (Deployment Protection).
- **Production:** nenhuma operação executada, nenhuma migration aplicada, nenhuma variável/credencial alterada.
- **Ambiente externo:** nenhuma integração externa nova é necessária para esta etapa; o cron reutiliza `CRON_SECRET` já existente.
