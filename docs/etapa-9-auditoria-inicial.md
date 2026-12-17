# Etapa 9 — Auditoria inicial (planos/assinaturas, ecossistema de agentes, marketplace e escalabilidade)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-ecosystem-scale` (criada a partir de `feature/manage-one-multiunit-api-ux`, Etapa 8; não de `main`)
- **Escopo:** planos e limites de assinatura, catálogo/ecossistema de agentes de IA com governança por empresa, marketplace de integrações, e escalabilidade das listagens e consultas.
- **Regra desta etapa:** nenhuma alteração em Production, nenhum commit na `main`, sem credenciais/segredos reais, sem alterações no Mercado Pago, sem serviços pagos, sem migrations destrutivas, sem dados fictícios ou botões vazios. Este documento consolida a auditoria feita **antes** de qualquer alteração de código.

## 1. O que já existia e foi reutilizado

### 1.1 Planos e assinaturas

- **Plano único:** `src/lib/config.ts` define `PLAN_NAME` (`ManageOne Completo`), `PLAN_PRICE_CENTS` (4990), `PLAN_PRICE_LABEL` (`R$ 49,90`), `PLAN_DESCRIPTION` ("Todos os cinco módulos e a inteligência artificial incluídos.") e `AI_MONTHLY_DEFAULT_LIMIT` (100). Marketing, termos, cancelamento, onboarding, `/assinatura` e cobrança usam esses valores.
- **Assinatura:** `Subscription` (empresa única) com `plan` (padrão `"GESTAO360_COMPLETO"`), `amountCents` (padrão 4990), `status`, `billingMode` (`PIX_MANUAL`/`CARD_RECURRING`), `providerPreapprovalId`, `nextChargeAt`, `currentPeriodStart/End`, `cancelAtPeriodEnd`, `suspendedAt`, `cancelledAt`; índices em `status`, `currentPeriodEnd` e `nextChargeAt`.
- **Regras puras:** `src/lib/payments/billing-rules.ts` (`hasActiveAccess`, `isRecurringActive`, `canStartPix`, `canStartRecurring`, `planNonRecurringCancellation`, `resolveNextChargeAt`), reutilizadas por tela, actions e testes.
- **Cobrança:** Pix e cartão recorrente via Mercado Pago com flags `MERCADOPAGO_*`; `docs/PAGAMENTOS.md` registra que `subscription_preapproval_plan` cai em `200 ignored` e que o plano é único. Não há modelo `Plan`, `Coupon` ou `Invoice`.
- **Limite mensal de IA:** `CompanySettings.aiMonthlyLimit` (padrão 100, editável em `/configuracoes` de 0 a 10000; 0 desativa) é lido por `getAiUsage` (`src/lib/services/ai.ts`), por `getCompanyMonthlyUsage`/`reserveMonthlyUsage` (`src/lib/ai/core/orchestrator.ts`), por `buildSnapshot` (`src/lib/ai/tools.ts`) e por `loadQuota` (`src/lib/ai/core/observability.ts`). Cada um desses pontos repetia o literal `100` como padrão.
- **Uso e status:** `/assinatura` exibe plano, valor, status, período e histórico de pagamentos; `/admin` lista empresas, assinaturas e pagamentos; `/admin/empresas/[id]` permite suspender/reativar e cancelar recorrência/não recorrência com auditoria e notificação.

### 1.2 IA, agentes e permissões

- **Modelos já existentes:** `AiSettings` (`enabled`, `provider`, `model`, `temperature`, `maxTokens`, `contextLimit`, `rateLimitPerMinute`, `allowedDomains`, `metadata`; único por empresa), `AiPermissionSetting` (`role`, `canUseAi`, `allowedReadTools`, `allowedWriteTools`, `requireApprovalForWrites`; único por empresa+perfil), `AiAgentConfig` (`agentId`, `enabled`, `maxTokens`, `temperature`, `contextLimit`; único por empresa+agente) e `AiAgentExecution` (métricas/auditoria por execução, com `correlationId` único e índices por empresa/período).
- **Orquestrador:** `src/lib/ai/core/orchestrator.ts` carrega `AiSettings` e `AiPermissionSetting` por empresa/perfil (`loadCompanyAiOverrides`) e bloqueia a execução quando `aiSettings.enabled === false` ou quando `buildAiPermissionProfile(ctx, permissionSetting).canUseAi` é falso. O perfil `PROPRIETARIO`/`ADMINISTRADOR` tem `canUseAi` conforme o override; `FUNCIONARIO` também depende do módulo `IA` e do `moduleAccess`.
- **Catálogo de 12 agentes:** `src/lib/ai/agents/catalog.ts` + `types.ts` definem os agentes (`gestao`, `financeiro`, `vendas`, `estoque`, `clientes`, `atendimento`, `operacoes`, `compras`, `rh`, `marketing`, `fiscal`, `suporte`), com `requiredRoles`, `requiredModules`, `allowedToolIds`, `executionConfig`, `version` e `active`. `SpecializedAgentRegistry.resolveForCompany` aplica `AiAgentConfig`; `evaluateAvailability` considera estado ativo, perfil e módulos; `listForContext` lista a disponibilidade real.
- **Métricas por agente:** `getCompanyAgentMetrics(companyId, periodDays)` agrega `AiAgentExecution` (total, multiagente, taxa de sucesso, duração média, tokens, por agente e top ferramentas).
- **API de agentes:** `GET /api/ai/agents` lista agentes, ferramentas e métricas (gestor); `PATCH /api/ai/agents` (somente gestor) valida com Zod estrito e faz upsert de `AiAgentConfig` com auditoria `ai.agent_config_updated`.
- **Segurança da IA:** `src/lib/ai/registry.ts` mantém `ALLOWED_TOOLS` (7 ferramentas somente leitura/lembrete) e `BLOCKED_OPERATIONS` (29 operações financeiras/administrativas/segurança, incluindo `alterar_plano`, `ativar_assinatura` e `liberar_funcionalidade_paga`); `src/lib/ai/autonomous/policy.ts` contém `isForbiddenAutonomousOperation`.
- **Telas atuais:** `/ia` exibe uso mensal, conversa, análise automática, lista de agentes disponíveis e permite escolher o agente no chat; `/operacoes-autonomas` usa `requireModule("IA")`.

### 1.3 Escalabilidade

- **Paginação existente:** `src/lib/pagination.ts` (`parsePage`, `sanitizeSearch`, `MAX_PAGE`), `src/components/ui/pagination.tsx` (`Pagination`) e páginas de clientes, orçamentos, ordens, estoque e financeiro já usam `skip`/`take` + contagem.
- **Listas com teto fixo (sem paginação):**
  - CRM (`src/app/(app)/crm/page.tsx`): oportunidades com `take: 300`, clientes para selects com `take: 500`, membros com `take: 200`, vínculos de tag com `take: 100`.
  - Compras (`src/app/(app)/compras/page.tsx`): fornecedores e produtos com `take: 500`, pedidos com `take: 100`.
  - Equipe (`src/app/(app)/equipe/page.tsx`): membros com `take: 500` e indicadores calculados sobre a lista carregada.
  - Admin (`src/app/(admin)/admin/page.tsx`): empresas com `take: 100` (já há contagem total separada).
- **Índices:** as tabelas novas da Etapa 8 (`Unit`, `ApiKey`) têm índices por empresa; `PurchaseOrder` tem `(companyId, status)` e `(companyId, createdAt)`; falta índice para `CrmOpportunity` por `(companyId, updatedAt)` (ordenação do pipeline), para `CustomerTagLink` por `(companyId, createdAt)` (lista de aplicações recentes) e para a contagem de chaves ativas em `ApiKey` por `(companyId, active)`.
- **Medições anteriores:** `docs/RELATORIO-PROGRESSO-MISSAO2.md` e `docs/TESTES.md` registram benchmark local (19 consultas representativas) sem gargalo comprovado no volume atual, sem teste de carga e sem validação em Production. `docs/PENDENCIAS-OPERACIONAIS.md` registra a pendência OP-09 (plano Vercel Hobby: cron 1x/dia, uso não comercial).

## 2. Lacunas encontradas

| ID | Lacuna | Impacto |
| --- | --- | --- |
| A1 | Plano e limites não têm fonte única: o código `GESTAO360_COMPLETO` de `Subscription.plan` não é reconhecido em nenhum lugar, e o padrão `100` do limite de IA está repetido em 4 módulos, divergindo do `AI_MONTHLY_DEFAULT_LIMIT` de `config.ts`. | Divergência silenciosa se o plano ou o padrão mudarem; `Subscription.plan` fica sem validação visível. |
| A2 | O limite de 20 chaves ativas de API está hardcoded em `configuracoes/api/actions.ts`, sem relação com o plano. | Limite de plano espalhado pelo código, difícil de auditar e testar. |
| A3 | Não existe página de plano/limites para a empresa ver o que está incluído e o consumo real (IA, unidades, chaves de API ativas, pessoas). `/assinatura` é restrita a gestores e focada em cobrança. | Suporte e cliente não têm visão consolidada do plano e do uso. |
| A4 | `AiSettings.enabled` e `AiPermissionSetting.canUseAi` já bloqueiam a execução no orquestrador, mas **não há tela nem Server Action** para o gestor configurá-los: hoje só o banco (ou seeded) os altera. | Governança de IA incompleta para o cliente. |
| A5 | `AiAgentConfig` só é ajustável via `PATCH /api/ai/agents`; a página `/ia` apenas lista os agentes. Não há UI/Server Action para ativar/desativar agentes ou ajustar `maxTokens`/`temperature`/`contextLimit`, nem tela de métricas de execução (`AiAgentExecution`). | Ecossistema de agentes existe no backend, mas não é operável pelo gestor pela interface. |
| A6 | Não há registro do escopo de "marketplace": não existem modelos, provedores externos autorizados nem credenciais para integrações de terceiros; qualquer vitrine com botões de "instalar" seria simulada. | Decisão de escopo: entregar o ecossistema **interno** de agentes (catálogo real, ativação, permissões, métricas) e registrar o marketplace externo como bloqueio de decisão/credenciais. |
| A7 | CRM, Compras, Equipe e Admin usam `take` fixo (300/500/200/100) sem paginação e sem contagem visível; em volumes maiores a lista é truncada silenciosamente. | Escalabilidade e transparência dos dados. |
| A8 | `Pagination` só suporta o parâmetro `page`, o que impede duas listagens paginadas independentes na mesma página (CRM e Compras). | Bloqueio técnico para paginar as duas tabelas de cada tela. |
| A9 | Faltam índices para as ordenações/contagens acima (`CrmOpportunity(companyId, updatedAt)`, `CustomerTagLink(companyId, createdAt)`, `ApiKey(companyId, active)`). | Varredura crescente com o volume da empresa. |

## 3. Decisões de escopo

### 3.1 Entregue nesta etapa

1. **Fonte única de plano e limites (`src/lib/plans.ts`):** catálogo com `PLAN_CODE = "GESTAO360_COMPLETO"`, nome, descrição, preço e limites do plano (`aiMonthlyLimit` padrão 100 e `maxActiveApiKeys` 20), com `resolvePlan(code)` sem fallback silencioso (código desconhecido retorna `null` e a tela avisa). Todos os padrões `100` de limite de IA e o limite de chaves de API passam a consumir esse catálogo, preservando o comportamento atual.
2. **Página `/configuracoes/plano`:** visão de plano e limites com dados reais: nome/descrição/preço do plano, status/período da assinatura, alerta se `Subscription.plan` não estiver no catálogo, e consumo real (mensagens de IA no mês via `getAiUsage`, unidades cadastradas, chaves de API ativas contra o limite do plano, pessoas com acesso). Sem botões que não executam ação real.
3. **Tela `/configuracoes/ia` (governança e ecossistema de agentes):**
   - Ativar/desativar o uso da IA na empresa (`AiSettings.enabled`) via Server Action com `requireManager`, Zod estrito e auditoria (`ai.settings_updated`).
   - Permissões por perfil (`PROPRIETARIO`, `ADMINISTRADOR`, `FUNCIONARIO`): `canUseAi` via upsert de `AiPermissionSetting` (preservando os demais campos existentes), com auditoria (`ai.permission_updated`). Somente campos que têm efeito real no orquestrador são expostos; `requireApprovalForWrites`, `allowedReadTools` e `allowedWriteTools` não têm efeito hoje e não viram controles fictícios.
   - Catálogo dos 12 agentes especializados com disponibilidade real, módulos/perfis exigidos e ferramentas permitidas; ativar/desativar e ajustar `maxTokens` (150–1500), `temperature` (0–1) e `contextLimit` (2–16) por agente via `AiAgentConfig`, com auditoria (`ai.agent_config_updated`).
   - Métricas reais dos últimos 30 dias via `getCompanyAgentMetrics` (execuções, taxa de sucesso, duração média, tokens, por agente e ferramentas mais usadas), com estado vazio quando não há execuções.
   - A validação do `PATCH /api/ai/agents` e das Server Actions passa a compartilhar o mesmo schema Zod (`src/lib/validation/ai-governance.ts`), mantendo o contrato da API.
4. **Escalabilidade:**
   - `Pagination` ganha parâmetro opcional `pageParam` (padrão `"page"`, retrocompatível) para permitir duas listagens paginadas na mesma página.
   - CRM: pipeline de oportunidades paginado (`page`, 24 por página) com contagem; aplicações de tags paginadas (`linksPage`, 20 por página).
   - Compras: pedidos (`page`, 20) e fornecedores (`spage`, 20) paginados; indicadores calculados por `count`/`aggregate` no banco; opções do fornecedor para novos pedidos continuam vindo de consulta própria de ativos.
   - Equipe: membros paginados (`page`, 20) e indicadores por `count` no banco (não mais sobre a fatia carregada).
   - Admin: lista de empresas paginada (`page`, 25) usando a contagem total já existente.
   - Migration aditiva apenas com índices: `CrmOpportunity(companyId, updatedAt)`, `CustomerTagLink(companyId, createdAt)` e `ApiKey(companyId, active)`. Sem `DROP`, `TRUNCATE`, `DELETE` ou alteração de colunas/dados.
5. **Assinatura:** `/assinatura` passa a exibir a descrição do plano, um resumo de limites com link para `/configuracoes/plano` e aviso quando o código do plano registrado não está no catálogo. A cobrança (Mercado Pago) não é alterada.
6. **Testes e documentação:** testes puros do catálogo de planos, testes das actions de governança de IA (guardas, validação, isolamento por `companyId` da sessão, auditoria sem dados sensíveis), contratos de paginação/índices, atualização de `tests/tenant-integrity-migrations.test.ts`, `docs/ETAPA-9-ECOSSISTEMA-ESCALA.md` e `docs/etapa-9-relatorio-final.md`.

### 3.2 Bloqueado externamente / fora do escopo (registrado, sem simulação)

- **Marketplace externo de integrações/agentes de terceiros:** exige provedores autorizados, conta/credenciais e decisão de produto (revisão de segurança, termos, repasse). Não há nenhum provedor real cadastrado e a missão proíbe serviços pagos e credenciais não autorizadas. Não será criada vitrine com botões vazios.
- **Planos múltiplos e cobrança por plano no Mercado Pago:** alterar a integração de assinatura (`preapproval`/`preapproval_plan`) exige autorização específica e mudança no provedor; o Mercado Pago não será alterado nesta etapa. O catálogo atual representa o plano único vigente e permite evolução aditiva futura.
- **Cupons, faturas ou troca de plano com efeito financeiro:** dependem de decisão de precificação e integração de cobrança; não serão simulados.
- **Validação autenticada de Preview, Neon sandbox e Production:** permanecem com os mesmos bloqueios das etapas anteriores (Deployment Protection, portão do banco sandbox, proibição de tocar Production).
- **Teste de carga real:** sem ambiente dedicado; permanece a limitação registrada nos documentos de benchmark local.

## 4. Riscos e mitigação

| Risco | Mitigação |
| --- | --- |
| Alterar comportamento do limite de IA | Apenas o valor padrão passa a vir do catálogo (`CURRENT_PLAN.aiMonthlyLimit`), mantendo 100 e a precedência de `CompanySettings.aiMonthlyLimit`. |
| Quebrar contrato de `PATCH /api/ai/agents` | O schema compartilhado mantém os mesmos campos, faixas e `strictObject`; a rota continua exigindo gestor e auditando. |
| Expor controle sem efeito | Somente `AiSettings.enabled`, `AiPermissionSetting.canUseAi` e `AiAgentConfig.enabled/maxTokens/temperature/contextLimit` são editáveis; todos são lidos pelo orquestrador/registro de agentes. |
| Escrita entre empresas | Todas as actions usam `companyId` da sessão via `requireManager()`; nunca aceitam `companyId` de formulário. |
| Regressão de paginação | `parsePage` limita página; contagens no banco; `pageParam` é opcional e o comportamento padrão fica igual. |
| Migration destrutiva | Apenas `CREATE INDEX`; validada em PostgreSQL 18.7 isolado antes do commit. |

## 5. Estado de partida

- Branch `feature/manage-one-ecosystem-scale` criada de `6b57e38` (Etapa 8 concluída, PR #54), sem alterações de código.
- `scripts/unlock-account.ts` permanece não rastreado e fora de qualquer commit.
- Nenhuma migration será aplicada em Production.
