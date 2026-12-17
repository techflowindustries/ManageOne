# Etapa 9 — Planos e limites, governança de IA e escala do ecossistema

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-ecosystem-scale` (a partir de `feature/manage-one-multiunit-api-ux`, Etapa 8; não de `main`)
- **Dependência:** Etapas 4 (PR #50), 5 (PR #51), 6 (PR #52), 7 (PR #53) e 8 (PR #54) abertas, sem merge; esta etapa não altera a `main`.
- **Auditoria inicial:** [`docs/etapa-9-auditoria-inicial.md`](./etapa-9-auditoria-inicial.md)
- **Relatório final:** [`docs/etapa-9-relatorio-final.md`](./etapa-9-relatorio-final.md)

## 1. Escopo entregue

| Área | Entregue |
|---|---|
| Catálogo de planos/limites | Fonte única em `src/lib/plans.ts`: `PLAN_CODE = "GESTAO360_COMPLETO"`, `PLANS` com o plano vigente (`ManageOne Completo`), `CURRENT_PLAN`, `resolvePlan(code)` sem fallback silencioso (retorna `null` para código desconhecido) e `isApiKeyLimitReached(activeCount, plan)`. O catálogo reutiliza `PLAN_NAME`, `PLAN_DESCRIPTION`, `PLAN_PRICE_CENTS`, `PLAN_PRICE_LABEL` e `AI_MONTHLY_DEFAULT_LIMIT` de `config.ts`, com `aiMonthlyLimit` padrão 100 e `maxActiveApiKeys` 20. |
| Padrões centralizados | O literal `100` do limite mensal de IA foi substituído por `CURRENT_PLAN.aiMonthlyLimit` em `services/ai.ts` (`getAiUsage`), `ai/core/orchestrator.ts` (`getCompanyMonthlyUsage`/`reserveMonthlyUsage`), `ai/tools.ts` (snapshot) e `ai/core/observability.ts` (quota). O limite de 20 chaves ativas em `configuracoes/api/actions.ts` e na tela `/configuracoes/api` passa a consumir `resolvePlan` + `isApiKeyLimitReached`: assinatura ausente usa o plano vigente; código de plano desconhecido **falha fechado** (erro amigável na action e tela bloqueando a criação com aviso), sem conceder limites por engano. A precedência de `CompanySettings.aiMonthlyLimit` é preservada. |
| Página `/configuracoes/plano` | Visão de plano e limites para membros ativos da empresa: plano resolvido (nome, descrição, preço, código), status/período da assinatura, alerta explícito se `Subscription.plan` não está no catálogo ou se não há assinatura registrada, e consumo real: mensagens de IA no mês (`getAiUsage`, com barra e percentual), chaves de API ativas contra o limite do plano, unidades cadastradas e pessoas com acesso (`count`). Links para `/assinatura`, `/configuracoes/api` e `/configuracoes/ia` (gestor). Somente leitura e sem botões sem ação real. |
| Página `/configuracoes/ia` | Governança e ecossistema de agentes restrita a gestor (`requireManager`, tanto na página quanto nas actions): ativar/desativar o uso da IA na empresa (`AiSettings.enabled`); permitir/bloquear IA por perfil (`AiPermissionSetting.canUseAi`) para `PROPRIETARIO`, `ADMINISTRADOR` e `FUNCIONARIO`; catálogo real dos 12 agentes especializados com disponibilidade para o contexto da empresa, módulos/perfis exigidos, ferramentas permitidas e limitações de dados; ativar/desativar e ajustar `maxTokens` (150–1500, inteiro), `temperature` (0–1) e `contextLimit` (2–16, inteiro) por agente via `AiAgentConfig`; métricas reais dos últimos 30 dias via `getCompanyAgentMetrics` (execuções, taxa de sucesso, duração média, tokens, por agente e ferramentas mais usadas), com estado vazio. |
| Auditoria da governança | Eventos `ai.settings_updated`, `ai.permission_updated` e `ai.agent_config_updated` registram empresa, ator, alvo e apenas metadados não sensíveis (`enabled`, `role`, `agentId`). Nenhum prompt, resposta ou segredo é auditado ou exibido. |
| Contrato Zod compartilhado | `src/lib/validation/ai-governance.ts` define `aiAvailabilitySchema`, `aiRolePermissionSchema` e `updateAiAgentConfigSchema` (`strictObject`). O `PATCH /api/ai/agents` e a Server Action `updateAiAgentAction` usam o mesmo `updateAiAgentConfigSchema`, mantendo os mesmos campos, faixas e recusa de campos extras. |
| Integração com telas existentes | `/configuracoes` ganha cards para Plano e limites (todos os membros) e Governança de IA (gestor); `/ia` ganha link Governança de IA para gestores; `/assinatura` passa a exibir o nome/descrição/preço do plano resolvido, resumo de limites com link para `/configuracoes/plano` e aviso quando o código registrado não está no catálogo. A cobrança no Mercado Pago não foi alterada. |
| Escalabilidade das listagens | `src/lib/pagination.ts` ganha `buildPaginationHref(basePath, params, page, pageParam = "page")`; `Pagination` ganha `pageParam` opcional (padrão `"page"`, retrocompatível). CRM: oportunidades paginadas (`page`, 24 por página) com contagem e aplicações de tags paginadas (`linksPage`, 20); os indicadores por estágio continuam vindo de `groupBy`/`aggregate` no banco. Compras: pedidos (`page`, 20) e fornecedores (`spage`, 20) paginados, com totais por `count` e opções de fornecedores ativos em consulta própria. Equipe: membros (`page`, 20) paginados e indicadores (pessoas, ativos, administradores, funcionários, proprietário) por `count` no banco. Admin: empresas (`page`, 25) paginadas usando a contagem total já existente. |
| Migration aditiva | `20261217234500_ecosystem_scale_indexes` cria apenas três índices: `CrmOpportunity(companyId, updatedAt)`, `CustomerTagLink(companyId, createdAt)` e `ApiKey(companyId, active)`. Sem `DROP`, `TRUNCATE`, `DELETE` ou alteração de colunas/dados. |

## 2. Catálogo de planos e limites

- `PLAN_CODE = "GESTAO360_COMPLETO"` é o código persistido em `Subscription.plan`.
- `PLANS` contém um único plano vigente (`CURRENT_PLAN`) com:
  - `code`, `name`, `description`, `priceCents`, `priceLabel` derivados de `src/lib/config.ts`;
  - `aiMonthlyLimit = AI_MONTHLY_DEFAULT_LIMIT` (100);
  - `maxActiveApiKeys = 20`.
- `resolvePlan(code)` compara com os códigos do catálogo e retorna o plano ou `null`; não há fallback silencioso. As telas `/configuracoes/plano` e `/assinatura` avisam quando o código da assinatura não é reconhecido e exibem os valores do plano vigente apenas como referência explícita. Em `/configuracoes/api`, código desconhecido bloqueia a criação de chaves (a action retorna erro e a página não exibe o formulário); apenas a ausência de assinatura registrada usa o plano vigente.
- `isApiKeyLimitReached(activeCount, plan = CURRENT_PLAN)` normaliza o contador (não finito/negativo = 0, trunca decimais) e compara com `plan.maxActiveApiKeys`.
- O limite efetivo de mensagens de IA continua sendo `CompanySettings.aiMonthlyLimit` quando configurado, com queda para `CURRENT_PLAN.aiMonthlyLimit`; `0` desativa o uso da IA.

## 3. Governança de IA (`/configuracoes/ia`)

### 3.1 Ações

- **`updateAiAvailabilityAction`:** lê `enabled` do formulário aceitando explicitamente `true/on/1` e `false/off/0` (ausente ou inválido é recusado pelo Zod, nunca vira `false`), faz upsert de `AiSettings` por `companyId` da sessão e audita `ai.settings_updated`.
- **`updateAiRolePermissionAction`:** valida `role` em `PROPRIETARIO | ADMINISTRADOR | FUNCIONARIO` e `canUseAi` booleano explícito; faz upsert por `companyId_role` preservando os demais campos do registro e audita `ai.permission_updated`.
- **`updateAiAgentAction`:** valida com `updateAiAgentConfigSchema`; campos numéricos opcionais em branco viram `null` (limpam o override e voltam ao padrão do catálogo) e campos omitidos não alteram o valor atual no `update`; faz upsert por `companyId_agentId` e audita `ai.agent_config_updated`.

### 3.2 Escopo real dos controles

- Só são editáveis campos que têm efeito no runtime: `AiSettings.enabled` e `AiPermissionSetting.canUseAi` são lidos pelo orquestrador (`loadCompanyAiOverrides` / `buildAiPermissionProfile`), e `AiAgentConfig.enabled/maxTokens/temperature/contextLimit` são aplicados por `SpecializedAgentRegistry.resolveForCompany`. Campos sem efeito hoje (`allowedReadTools`, `allowedWriteTools`, `requireApprovalForWrites`) não viraram controles fictícios.
- A tela deixa explícito que desativar a IA na empresa vale para todos os perfis (inclusive proprietário e administradores) e que as análises automáticas com dados reais (sem IA externa) continuam disponíveis.
- O resumo de métricas usa `getCompanyAgentMetrics(companyId, 30)`; quando não há execuções, exibe estado vazio orientativo.

## 4. Paginação e índices

- **Helper puro:** `buildPaginationHref` ignora valores vazios, remove o parâmetro da página anterior, só escreve a página quando `page > 1` e codifica filtros com `URLSearchParams`. `Pagination` apenas delega ao helper com `pageParam` (padrão `"page"`).
- **CRM (`/crm`):** duas listagens independentes — pipeline (`page`, 24 por página) e aplicações de tags (`linksPage`, 20 por página) — cada uma preserva o parâmetro da outra via `params`. Contagens e valores por estágio continuam por `groupBy`/`aggregate`; o total de oportunidades usa `count`.
- **Compras (`/compras`):** pedidos (`page`, 20) e fornecedores (`spage`, 20); indicadores de fornecedores ativos usam `count` e a lista de opções para novos pedidos usa consulta própria de fornecedores ativos (limite 500), separada da lista paginada.
- **Equipe (`/equipe`):** membros (`page`, 20); indicadores por `count` (total, ativos, administradores, funcionários, proprietário) em vez de calculados sobre a fatia carregada.
- **Admin (`/admin`):** empresas (`page`, 25) com `skip`/`take` preservando os filtros `q` e `status` e exibindo `exibida(s) de total`.
- **Índices:** migration `20261217234500_ecosystem_scale_indexes` cria:
  - `ApiKey_companyId_active_idx` em `ApiKey(companyId, active)`;
  - `CrmOpportunity_companyId_updatedAt_idx` em `CrmOpportunity(companyId, updatedAt)`;
  - `CustomerTagLink_companyId_createdAt_idx` em `CustomerTagLink(companyId, createdAt)`.
- Aplicada com `prisma migrate deploy` em PostgreSQL 18.7 isolado (`manageone_staging` em WSL, 27 migrations) e verificada com consulta aos catálogos do PostgreSQL; nenhum dado real ou de Production foi tocado.

## 5. Permissões e segurança

- `companyId` e `userId` vêm sempre da sessão; nenhuma action aceita `companyId` de formulário (testes enviam `companyId` de outra empresa e confirmam que é ignorado).
- `/configuracoes/ia`: página e as três actions exigem `requireManager`; `/configuracoes/plano` usa `requireActiveSubscription` para leitura e só mostra atalhos de gestão para gestores.
- O `PATCH /api/ai/agents` continua exigindo sessão autenticada, assinatura ativa, módulo IA e gestor; o schema compartilhado recusa campos extras (`strictObject`).
- Automações agendadas exigem gestor também na **execução**: `runDueSchedules` desativa (com `lastStatus: CANCELLED`) agendamentos antigos cujo responsável não seja `PROPRIETARIO`/`ADMINISTRADOR`, sem executá-los pelo cron.
- Auditoria sem dados sensíveis; nenhum prompt, resposta, token ou segredo é incluído.
- Nenhuma variável de ambiente, credencial ou operação no Mercado Pago foi alterada; nada foi executado em Production.

## 6. Arquivos criados

- `docs/etapa-9-auditoria-inicial.md`
- `docs/ETAPA-9-ECOSSISTEMA-ESCALA.md`
- `docs/etapa-9-relatorio-final.md`
- `prisma/migrations/20261217234500_ecosystem_scale_indexes/migration.sql`
- `src/lib/plans.ts`
- `src/lib/validation/ai-governance.ts`
- `src/app/(app)/configuracoes/ia/{page.tsx,actions.ts,ai-governance-forms.tsx}`
- `src/app/(app)/configuracoes/plano/page.tsx`
- `tests/{plans.test.ts,ai-governance-actions.test.ts,pagination.test.ts}`

## 7. Arquivos modificados

- `prisma/schema.prisma` (3 índices aditivos)
- `src/lib/pagination.ts`, `src/components/ui/pagination.tsx`
- `src/app/(app)/crm/page.tsx`, `src/app/(app)/compras/page.tsx`, `src/app/(app)/equipe/page.tsx`, `src/app/(admin)/admin/page.tsx`
- `src/app/(app)/configuracoes/page.tsx`, `src/app/(app)/configuracoes/api/{actions.ts,page.tsx}`
- `src/app/(app)/ia/page.tsx`, `src/app/(app)/assinatura/page.tsx`
- `src/app/api/ai/agents/route.ts`
- `src/lib/services/ai.ts`, `src/lib/ai/core/orchestrator.ts`, `src/lib/ai/tools.ts`, `src/lib/ai/core/observability.ts`
- `tests/platform-actions.test.ts`, `tests/tenant-integrity-migrations.test.ts`, `tests/ai-api-routes.test.ts`

## 8. Testes automatizados

- **`tests/plans.test.ts`:** catálogo único, valores derivados de `config.ts`, `resolvePlan` sem fallback silencioso e `isApiKeyLimitReached` (limites, negativos, NaN, decimais e plano customizado).
- **`tests/ai-governance-actions.test.ts`:** guarda `requireManager` nas três actions; recusa de booleanos ausentes/inválidos; `companyId` sempre da sessão; upserts com os campos corretos; auditoria sem dados sensíveis; limpeza de override com campo vazio; faixas de `maxTokens`, `temperature` e `contextLimit`.
- **`tests/pagination.test.ts`:** `buildPaginationHref` (página 1 sem parâmetro, preservação de filtros, substituição de página, `pageParam` alternativo, codificação) e contrato de `parsePage`/`sanitizeSearch`.
- **`tests/ai-api-routes.test.ts`:** `PATCH /api/ai/agents` com gestor usando o schema compartilhado (escrita por empresa da sessão, auditoria sem dados sensíveis, `no-store`) e recusa 400 para campos obrigatórios ausentes, agente desconhecido, limites fora do contrato e `companyId` no corpo.
- **`tests/platform-actions.test.ts`:** limite de chaves ativas vindo do plano (`subscription.findUnique` + `apiKey.count`), falha fechada para código de plano desconhecido sem transação/criação/auditoria e uso do plano vigente quando a empresa não tem assinatura registrada.
- **`tests/tenant-integrity-migrations.test.ts`:** contrato da migration da Etapa 9 (três `CREATE INDEX`, sem comandos destrutivos).

## 9. Bloqueios externos e fora do escopo (sem simulação)

- **Marketplace externo de integrações/agentes de terceiros:** sem provedores reais cadastrados, credenciais ou decisão de produto; não foi criada vitrine com botões vazios.
- **Planos múltiplos, cupons, faturas e cobrança por plano no Mercado Pago:** dependem de decisão de precificação e autorização para alterar o Mercado Pago; a cobrança permanece a do plano único.
- **Preview autenticado:** a URL de Preview fica sob Deployment Protection da Vercel; a validação visual autenticada depende de login do proprietário.
- **Neon sandbox:** continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (banco com empresas reais); a migration foi validada no PostgreSQL local isolado em WSL.
- **Teste de carga real:** sem ambiente dedicado; permanecem as limitações registradas nos documentos de benchmark local.
- **Production:** não acessada e não alterada.
