# Etapa 7 — Inteligência: BI, previsões, copiloto, relatórios inteligentes e construtor de automações

Documentação técnica dos módulos de inteligência, da migration
`20261217200000_intelligence_bi`, da tela `/inteligencia` e da integração com o
cron protegido. Este documento **não** contém segredos.

## 1. Visão geral

| Recurso | Rota/arquivo | `ModuleKey` | Quem pode usar | Auditoria |
|---|---|---|---|---|
| BI, insights, previsão e copiloto | `/inteligencia` (`src/app/(app)/inteligencia/page.tsx`) | `RELATORIOS` | Módulo liberado | — |
| Salvar/remover relatório inteligente | actions `createBiReportAction` / `deleteBiReportAction` | `RELATORIOS` | `isManager` | `bi.report_created` / `bi.report_deleted` |
| Criar/pausar/remover automação | actions `createBiAutomationAction` / `toggleBiAutomationAction` / `deleteBiAutomationAction` | `RELATORIOS` | `isManager` | `bi.automation_created` / `_toggled` / `_deleted` |
| Avaliação das automações | `GET /api/cron/autonomous` → `runBiAutomations(now)` | — | Cron autenticado por `CRON_SECRET` | `bi.automation_triggered` |
| Relatórios operacionais existentes | `/relatorios` | `RELATORIOS` | Módulo liberado | — |

Não foi criada nova `ModuleKey` nem nova variável de ambiente. O cron reutiliza
`CRON_SECRET` (Bearer ou `x-cron-secret`, comparação em tempo constante).

## 2. Modelo de dados e migration

Migration aditiva `prisma/migrations/20261217200000_intelligence_bi/migration.sql`
(sem `DROP`, `TRUNCATE` ou alteração de dados existentes).

**Novos enums:**

- `BiAutomationMetric`: `RECEITA_MES`, `ORCAMENTOS_PARADOS`, `ESTOQUE_BAIXO`,
  `ORDENS_ATRASADAS`, `CLIENTES_INATIVOS`, `CONTAS_VENCIDAS`.
- `BiAutomationOperator`: `MAIOR_QUE`, `MENOR_QUE`, `MAIOR_OU_IGUAL`,
  `MENOR_OU_IGUAL`.
- `BiAutomationAction`: `CRIAR_LEMBRETE`, `ENVIAR_NOTIFICACAO`.

**Tabelas novas (3):**

- `BiReport` — `title`, `preset`, `periodFrom`, `periodTo`, `narrative`,
  `highlights` (JSON), `snapshot` (JSON), `createdById`, `createdAt`.
  Índice `(companyId, createdAt)`.
- `BiAutomationRule` — `name`, `metric`, `operator`, `threshold` (Int; centavos
  para `RECEITA_MES`, contagem inteira para os demais), `action`, `priority`
  (`Priority` existente), `message`, `cooldownHours` (1–168 validado na
  aplicação), `active`, `lastRunAt`, `lastTriggeredAt`, `lastValue`,
  `lastResult`, `createdById`. Índice `(companyId, active)`.
- `BiAutomationRun` — `ruleId`, `value`, `action`, `result`, `createdAt`.
  Índices `(companyId, ruleId, createdAt)` e `(companyId, createdAt)`.

### Integridade multiempresa

- As 3 tabelas têm `companyId` com FK para `Company` (`onDelete: Cascade`) e
  `@@unique([companyId, id])`.
- FKs de membership: `BiReport (companyId, createdById)` e
  `BiAutomationRule (companyId, createdById)` referenciam
  `Membership(companyId, userId)` — criador precisa ser membro da mesma empresa.
- FK composta: `BiAutomationRun (companyId, ruleId)` referencia
  `BiAutomationRule(companyId, id)` — não é possível registrar disparo contra
  regra de outra empresa; remover a regra remove o histórico (`Cascade`).

A migration foi aplicada em **PostgreSQL 18.7 isolado** (`manageone_staging` em
WSL) e verificada com dados de teste próprios (removidos ao final): 3 bloqueios
cruzados confirmados (relatório/regra com criador de outra empresa e disparo com
regra de outra empresa), caminhos válidos aceitos e limpeza em cascata zerada ao
remover a empresa.

## 3. Analytics puro (`src/lib/bi/analytics.ts`)

Funções sem banco, `server-only` ou cookies, testáveis diretamente:

- `fillMonthlyHistory(endPeriod, months, rows)` — completa a série de 6 meses
  (padrão `BI_HISTORY_MONTHS = 6`) preenchendo meses sem movimento com zero.
  A série usa receita de agendamentos `CONCLUIDO` no fuso `America/Sao_Paulo`.
- `linearRegression(values)` — mínimos quadrados sobre índice 0..n-1 e R².
- `forecastRevenue(history, horizon = 3)` — projeta os próximos 3 meses,
  nunca negativo, com `trend` (`alta`/`queda`/`estavel`/`indefinida`),
  `trendPercent`, `r2` e `confidence`:
  - `alta`: ≥ 6 pontos e R² ≥ 0,6;
  - `media`: ≥ 3 pontos e R² ≥ 0,3;
  - `baixa`: caso contrário (inclui menos de 3 pontos).
  A UI declara a ressalva metodológica (não considera sazonalidade, preço ou
  campanhas; não é garantia de resultado).
- `buildBiInsights(metrics, forecast)` — alertas determinísticos priorizados
  (Financeiro vencido, ordens atrasadas, orçamentos parados, estoque baixo,
  faltas, queda prevista, pressão de caixa, clientes inativos; ou “nenhum alerta
  crítico”).
- `buildBiCopilot(metrics, forecast)` — prioridades de ação ordenadas
  (`alta`/`media`/`baixa`) com link para a tela operacional correspondente.
- `buildBiNarrative(metrics, forecast, insights)` — resumo em texto gerado sem
  LLM a partir dos números reais.
- `compareMetric(value, operator, threshold)` — comparação usada nas automações.
- `BI_METRIC_UNITS` — unidade de cada métrica (`cents` apenas para
  `RECEITA_MES`).

## 4. Serviço de BI (`src/lib/bi/service.ts`)

- `getBiSnapshot(companyId, preset, { includeFinance, includeCrm }, now?)`:
  - resolve o período com `resolveRange` (presets `mes`, `30`, `90`, `ano`);
  - reutiliza `getOperationalReport` e `analyzeCompany` com o `companyId`
    recebido;
  - consulta a série mensal com `$queryRaw` **parametrizada** por `companyId`,
    escopo de datas e status `CONCLUIDO` (sem SQL dinâmico);
  - consulta Financeiro (aberto a receber, aberto a pagar, vencidos) e CRM
    (oportunidades abertas) **somente** quando os módulos estão liberados;
  - devolve métricas, histórico, previsão, insights, copiloto e narrativa.
- `createBiReport({ companyId, userId, title, preset, options })`: gera o
  snapshot no período e persiste o `BiReport` com autor da sessão. Chamado
  apenas pela action restrita a gestor.

## 5. Automações de BI (`src/lib/bi/automations.ts`)

`runBiAutomations(now)` é chamada pelo cron após `runDueSchedules` e devolve
`{ evaluated, triggered, skipped }`.

**Métricas reais avaliadas (sempre com o `companyId` da regra):**

| Métrica | Cálculo |
|---|---|
| `RECEITA_MES` | Soma de `priceCents` de agendamentos `CONCLUIDO` no mês corrente (fuso `America/Sao_Paulo`) até `now` (em centavos). |
| `ORCAMENTOS_PARADOS` | Orçamentos `ENVIADO`/`AGUARDANDO` criados há mais de 5 dias. |
| `ESTOQUE_BAIXO` | Produtos ativos com `quantity <= minStock`. |
| `ORDENS_ATRASADAS` | Ordens `ABERTA`/`EM_ANDAMENTO`/`AGUARDANDO` com `dueAt < now`. |
| `CLIENTES_INATIVOS` | Clientes com ao menos um agendamento e `lastInteractionAt` nulo ou há mais de 30 dias. |
| `CONTAS_VENCIDAS` | Lançamentos `PENDENTE` com `dueDate < now`. |

**Ciclo de execução:**

1. Busca regras ativas (limite de 200 por execução, ordenadas por empresa).
2. Ignora regras em cooldown (`lastTriggeredAt + cooldownHours > now`).
3. Calcula o indicador uma vez por `(companyId, métrica)` no lote.
4. Condição não atendida: atualiza `lastRunAt`, `lastValue` e
   `lastResult = "Condição não atendida"` com guarda otimista.
5. Condição atendida: adquire a trava com `updateMany` condicional
   (`lastTriggeredAt` anterior) e só então executa a ação:
   - `CRIAR_LEMBRETE` → `upsertReminder` com `sourceKey`
     `bi-auto:<ruleId>:<timestamp>`, tipo `TAREFA`, prioridade da regra,
     `relatedType = "BiAutomationRule"`;
   - `ENVIAR_NOTIFICACAO` → `notifyCompany` com tipo `SISTEMA`, prioridade da
     regra e link `/inteligencia`.
6. Registra o resultado na regra, cria `BiAutomationRun` e chama `audit`
   (`bi.automation_triggered`) com `actorUserId: null` e
   `metadata.origin = "system"` (o disparo é do cron, não do usuário que criou
   a regra) e os demais metadados — sem a mensagem da regra.
   Falha na ação é registrada como `"Falha ao executar a ação"` e não derruba o
   cron.

Nunca há envio externo (WhatsApp/e-mail), cobrança ou movimentação financeira.

## 6. Validação (`src/lib/validation/intelligence.ts`)

- `biReportSchema`: título 2–120 caracteres e preset no enum `mes|30|90|ano`.
- `biReportIdSchema` / `biAutomationIdSchema`: id 1–80 caracteres.
- `biAutomationRuleSchema`: nome 2–120, métrica/operador/ação/prioridade em
  enums estritos, mensagem 3–500, `cooldownHours` inteiro entre 1 e 168.
- `parseBiThreshold(metric, raw)`: converte para centavos em `RECEITA_MES`
  (aceita formato brasileiro, sem negativos) ou inteiro ≥ 0 nos demais; recusa
  valores acima de `Int` (2.147.483.647).

## 7. Segurança e permissões

- `companyId` e `userId` vêm sempre da sessão; o servidor nunca aceita empresa
  do formulário.
- Toda action de escrita exige `requireModule("RELATORIOS")` + `isManager`;
  remoção/atualização usam `where: { id, companyId }` para impedir operação em
  dados de outra empresa.
- Financeiro e CRM só compõem o snapshot quando `canAccessModule` libera o
  módulo para o perfil ativo.
- Auditoria de disparo automático usa ator nulo e `origin: "system"`, sem
  atribuir a execução do cron ao criador da regra; não grava mensagem da regra
  nem snapshot completo.
- Nenhuma operação em Production; nenhuma variável/credencial alterada.

## 8. Interface (`/inteligencia`)

- Cabeçalho com seleção de período (`mes`, `30`, `90`, `ano`) e link para
  `/relatorios`.
- Stat tiles: receita do período, ticket médio, receita prevista do próximo mês
  e confiança/R² da projeção; segunda linha opcional com Financeiro (a receber,
  a pagar, vencidos) e CRM (oportunidades abertas).
- Narrativa determinística do período.
- Gráfico de barras dos últimos 6 meses e cartões da previsão de 3 meses com
  ressalva metodológica.
- Insights priorizados e copiloto de decisões com links para as telas
  operacionais.
- Relatórios inteligentes salvos: criação (gestor), lista com narrativa,
  seleção por `?r=<id>` com destaques, remoção (gestor).
- Construtor de automações (gestor): formulário com métrica, operador, limite,
  ação, prioridade, cooldown e mensagem; tabela de regras com status, última
  avaliação, último valor/disparo e ações de pausar/reativar/remover; histórico
  dos 20 disparos mais recentes. Funcionário vê apenas orientação de permissão.

Integração de navegação: item “Inteligência” em `src/lib/navigation.ts`
(ícone `BrainCircuit` em `src/components/app-shell.tsx`, módulo `RELATORIOS`),
título de página e bloqueio `/inteligencia` em `src/app/robots.ts`.

## 9. Testes

- `tests/bi-analytics.test.ts` (7 testes): meses/série com zeros, regressão
  linear/R², previsão (alta, queda, vazia, um ponto), operadores, insights,
  copiloto e narrativa, schemas e `parseBiThreshold`.
- `tests/bi-service-automations.test.ts` (10 testes): snapshot com/sem módulos,
  `companyId` em todas as consultas, `createBiReport`, disparo de notificação e
  lembrete, cooldown, condição não atendida, trava otimista, falha da ação sem
  derrubar o cron, e fórmula/empresa de cada um dos 6 indicadores.
- `tests/intelligence-actions.test.ts` (13 testes): bloqueio de funcionário em
  todas as escritas, validação de título/período/limite/cooldown, conversão
  monetária, isolamento por `companyId`, auditoria sem conteúdo da mensagem.
- `tests/tenant-integrity-migrations.test.ts`: contrato SQL da Etapa 7.
- `tests/ai-health-and-cron-routes.test.ts`: atualizado para confirmar que a
  avaliação de BI ocorre após os agendamentos e não roda sem segredo.

## 10. Limitações conhecidas

- A previsão é regressão linear simples sobre até 6 meses de receita concluída;
  não modela sazonalidade, preço ou campanhas e depende de histórico concluído.
- O snapshot usa o instante atual; relatórios salvos guardam o retrato do
  momento em que foram criados.
- As automações rodam quando o cron é chamado (agendamento do `vercel.json` e
  gatilho manual/protegido); sem chamadas ao cron, não há avaliação.
