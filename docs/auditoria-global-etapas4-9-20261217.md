# Auditoria global final — Etapas 4 a 9 (Manage One)

- **Data:** 2026-12-17
- **Base:** `origin/main` em `c04cac5` (nenhum commit na `main`)
- **Pilha auditada (rebase final, laços lineares conferidos por `git merge-base --is-ancestor`):**
  - Etapa 4 — `feature/manage-one-production-reliability` → `07236cc` (correção documental `docs(etapa-4): documenta migration AiHealthAlert e deduplicacao atomica`)
  - Etapa 5 — `feature/manage-one-business-management` → `e864a55`
  - Etapa 6 — `feature/manage-one-whatsapp-attendance` → `ee85375` (correções de revisão `05333cf` + docs `ee85375`)
  - Etapa 7 — `feature/manage-one-intelligence-bi` → `a3e0120`
  - Etapa 8 — `feature/manage-one-multiunit-api-ux` → `a8d6ae7`
  - Etapa 9 — `feature/manage-one-ecosystem-scale` → `c3b743a` (correção de revisão `5ec2628` + docs `c3b743a`)
- **Regra da auditoria:** revisão do repositório, do GitHub, dos documentos das etapas e consultas **somente leitura** aos catálogos do PostgreSQL de Production (Neon). Nenhuma operação em Production, nenhum merge, nenhuma migration aplicada em Production ou no Neon sandbox, nenhuma credencial alterada, nenhum dado real excluído, nenhuma mensagem/cobrança real disparada. `scripts/unlock-account.ts` permanece não rastreado e fora de todos os commits.
- **Relatórios individuais:** [`etapa-4`](./etapa-4-relatorio-final.md), [`etapa-5`](./etapa-5-relatorio-final.md), [`etapa-6`](./etapa-6-relatorio-final.md), [`etapa-7`](./etapa-7-relatorio-final.md), [`etapa-8`](./etapa-8-relatorio-final.md) e [`etapa-9`](./etapa-9-relatorio-final.md).
- **PR desta auditoria:** [#56](https://github.com/techflowindustries/ManageOne/pull/56) (somente documentação; base atual `feature/manage-one-ecosystem-scale`, com diff de um único arquivo). Depende do PR #55; após a integração de #55, mudar a base de #56 para `main` e confirmar novamente que o diff contém somente este documento.

## 1. Veredito consolidado

As Etapas 4 e 5 foram **corrigidas** conforme a missão e as Etapas 6–9 passaram por **auditoria de segurança e revisão funcional no código real**, com correção dos achados críticos/altos/médios viáveis e dos quatro achados da revisão funcional final (seção 7.4). A inconsistência documental da Etapa 4 (migration `AiHealthAlert` não documentada) foi corrigida em `07236cc` e propagada por rebase a E5→E9 com os patches das etapas preservados (verificados idênticos antes/depois).

Os seis PRs (#50–#55) estão **abertos para `main`, sem merge**, com `validate`, `CodeQL`/`Analyze` **verdes** e relação `MERGEABLE`/`CLEAN` nos cabeçalhos finais.

O topo da pilha (Etapa 9, `c3b743a`) tem **66 arquivos de teste e 921 testes passando**, typecheck, lint, `prisma validate`, `prisma generate`, build e `npm audit --audit-level=high` (0 vulnerabilidades) aprovados após as correções. As **27 migrations** do repositório foram aplicadas sem erro em **PostgreSQL descartável** (`PGlite`/PostgreSQL em WASM) — 67 tabelas, 257 índices, 175 FKs, 40 enums, colunas de `AiHealthAlert` conferidas.

**Classificação final: APROVADO COM RESSALVAS.** As ressalvas são: (a) isolação do Preview **não comprovável** pela CLI e validação autenticada impossibilitada pela Deployment Protection (seção 10); (b) achado de checksum em `_prisma_migrations` de Production a tratar na janela autorizada (seção 6.2); (c) achados residuais de severidade baixa (seção 7.2); (d) bloqueios externos e decisões humanas (seção 9); (e) nenhuma operação em Production/Mercado Pago e nenhum merge executados por regra da missão.

## 2. PRs das etapas e estado no GitHub

| PR | Etapa | Branch | Cabeçalho final | Escopo principal | Testes no topo | Estado |
|---|---|---|---|---|---|---|
| [#50](https://github.com/techflowindustries/ManageOne/pull/50) | 4 | `feature/manage-one-production-reliability` | `07236cc` | Confiabilidade/observabilidade da IA, health somente leitura, alertas atômicos no cron, migration `AiHealthAlert`, recuperação, circuit breaker, multi-tenant | 51 arquivos / 670 testes | OPEN |
| [#51](https://github.com/techflowindustries/ManageOne/pull/51) | 5 | `feature/manage-one-business-management` | `e864a55` | Financeiro, CRM, Compras, RH e Documentos com validação de conteúdo real no upload | 53 / 718 | OPEN |
| [#52](https://github.com/techflowindustries/ManageOne/pull/52) | 6 | `feature/manage-one-whatsapp-attendance` | `ee85375` | WhatsApp Cloud API, inbox, automações, IA e atendimento humano (webhook endurecido, posse no envio, cota/governança da IA) | 56 / 796 | OPEN |
| [#53](https://github.com/techflowindustries/ManageOne/pull/53) | 7 | `feature/manage-one-intelligence-bi` | `a3e0120` | BI, previsão, insights/copiloto, relatórios e automações | 59 / 827 | OPEN |
| [#54](https://github.com/techflowindustries/ManageOne/pull/54) | 8 | `feature/manage-one-multiunit-api-ux` | `a8d6ae7` | Unidades/filiais, personalização, API pública v1, importação CSV e UX | 63 / 894 | OPEN |
| [#55](https://github.com/techflowindustries/ManageOne/pull/55) | 9 | `feature/manage-one-ecosystem-scale` | `c3b743a` | Planos/limites, governança de IA, catálogo de agentes, escala das listagens e autonomia fail-closed (agendamentos exigem gestor também na execução) | 66 / 921 | OPEN |
| [#56](https://github.com/techflowindustries/ManageOne/pull/56) | Docs | `docs/auditoria-global-etapas4-9-20261217` | (este commit) | Somente este documento; base E9 | — | OPEN |

- **Checks do GitHub nos cabeçalhos finais** (push da pilha em 2026-12-17; `gh pr checks` após o push final): `validate`, `CodeQL` e `Analyze (actions)`/`Analyze (javascript-typescript)` **SUCCESS** em #50–#55; PRs `MERGEABLE`/`CLEAN`. O PR #56 foi rebaseado sobre o novo topo da E9 e seus checks foram reexecutados após o push.
- **Alertas CodeQL abertos:** consulta à API de code scanning (`state=open`) após os checks finais retornou **0 alertas**.
- Todos os relatórios individuais têm o checklist de 26 itens sem nenhuma linha `Pendente`, `Parcial` ou `Bloqueado`; as correções desta auditoria estão refletidas no código e nos testes.

## 3. Pilha de branches, commits e ordem de merge

- A pilha foi reconstruída por rebase `--onto` mantendo ancestralidade linear e sem merge: `07236cc` (E4) → `e864a55` (E5) → `ee85375` (E6) → `a3e0120` (E7) → `a8d6ae7` (E8) → `c3b743a` (E9). Todos os elos confirmados com `git merge-base --is-ancestor`.
- Os patches de cada etapa foram comparados (`git diff` antes/depois do rebase) e são **idênticos**; os documentos da Etapa 4 têm o mesmo blob em todas as branches E5→E9.
- A `main` local/remota **não foi alterada** (`c04cac5`); nenhum merge, promovido ou deploy `--prod` foi executado.
- Como cada PR tem base `main`, o diff de um PR posterior inclui as etapas anteriores. A ordem obrigatória de revisão/merge é **#50 → #51 → #52 → #53 → #54 → #55** (depois #56), com as migrations aplicadas conforme o plano da seção 12.
- O PR desta auditoria é o [#56](https://github.com/techflowindustries/ManageOne/pull/56), apenas documental e no topo da pilha final.

## 4. Validação consolidada

| Verificação | Resultado | Evidência |
|---|---|---|
| `vitest run` por branch | E4 51/670 · E5 53/718 · E6 56/796 · E7 59/827 · E8 63/894 · **E9 66 arquivos / 921 testes** | Execuções locais nos commits finais de cada branch |
| `tsc --noEmit` por branch | 0 erros em E4, E5, E6, E7, E8 e E9 | `.next` removido e `prisma generate` refeito por branch |
| `npm run lint` | Passou (0 erros) | Local na E6 e na E9 |
| `npx prisma validate` | Schema válido | Local na E9 |
| `npx prisma generate` | Client gerado | Local na E9 |
| `npm run build` | Passou (`.next/BUILD_ID` gerado) | Local na E9, após remover `.next` e após as correções da revisão |
| `npm audit --audit-level=high` | **0 vulnerabilidades** | Local na E9 |
| Migrations em PostgreSQL descartável | **27 migrations** aplicadas sem erro em **PGlite**; 67 tabelas, 257 índices, 175 FKs, 40 enums; `AiHealthAlert` com colunas `id`, `companyId`, `kind`, `lastEmittedAt`, `createdAt`, `updatedAt` | `PGlite` sobre `prisma/migrations` + cluster PostgreSQL 18.7 descartável (`initdb` em WSL), removido ao final |
| Codificação UTF-8 | 0 arquivos com U+FFFD ou mojibake nos documentos/código alterados | Varredura Node nos arquivos rastreados |
| Testes ignorados / `only` | Nenhum `.skip`/`.only`/`.todo` em `tests/` | Varredura estática |
| Segredos / arquivos temporários | Nenhum `.env`, chave privada, token ou `scripts/unlock-account.ts` rastreado; diff contra `main` sem padrões de segredo | `git ls-files` e varredura do diff |
| GitHub Actions | `validate`, `CodeQL`/`Analyze` **SUCCESS** nos 6 PRs (#50–#55) | `gh pr checks` nos cabeçalhos finais |
| CodeQL | **0 alertas abertos** no repositório | API de code scanning (`state=open`) após os checks finais |

## 5. Entregas por etapa (resumo)

| Etapa | Entregas verificadas | Migration | Documentação |
|---|---|---|---|
| 4 | Confiabilidade do provedor de IA, observabilidade e saúde da IA com **GET `/api/ai/health` exclusivamente leitura**, alertas emitidos pelo **cron autenticado** `/api/cron/autonomous` com **deduplicação atômica no PostgreSQL** (`AiHealthAlert` com único `(companyId, kind)` + cooldown `AI_ALERT_COOLDOWN_MINUTES`, padrão 360 min), recuperação de locks/agendas, cron autônomo autenticado (`CRON_SECRET` em tempo constante), sanitização de metadados, aprovações com hash e isolamento multiempresa | `20261217100000_ai_health_alert_dedupe` | [técnica](./ETAPA-4-CONFIABILIDADE-IA.md) · [relatório](./etapa-4-relatorio-final.md) |
| 5 | Módulos Financeiro, CRM, Compras, RH e Documentos. Upload com **validação de conteúdo real por magic bytes** (PDF, PNG, JPEG, WebP, DOCX, XLSX), OOXML como ZIP válido com componentes internos, proteção contra ZIP bombs e caminhos maliciosos (`../`, absolutos, excesso de entradas/tamanho descompactado), limite de 10 MB validado no servidor, isolamento por `companyId`, autorização de upload/consulta/download, download autenticado com `Content-Disposition: attachment` e `X-Content-Type-Options: nosniff`, nomes seguros; armazenamento em `Bytes` mantido (sem migração de storage) | `20261217150000_business_management` | [técnica](./ETAPA-5-GESTAO-EMPRESARIAL.md) · [relatório](./etapa-5-relatorio-final.md) |
| 6 | WhatsApp Cloud API: contas com token AES-256-GCM (AAD = `phoneNumberId`), inbox, envio manual com **posse da conversa** (funcionário não envia em conversa em atendimento por outro membro; gestor pode), **webhook com rate limit por IP (300/60 s), HMAC-SHA256 em tempo constante, limite de 1 MB em bytes UTF-8, `object` obrigatório `whatsapp_business_account`, `challenge` restrito por regex e logs apenas com `errorName`/ids**, automações, respostas de IA com pausa ao assumir atendimento, **governança (`AiSettings.enabled`/módulo `IA`) e cota mensal (`AiUsage` + `CompanySettings.aiMonthlyLimit`) com reserva atômica e devolução em falha**, encerramento/reabertura e marcação de leitura restritas a responsável ou gestor | `20261217180000_whatsapp_commercial` | [técnica](./ETAPA-6-WHATSAPP.md) · [relatório](./etapa-6-relatorio-final.md) |
| 7 | BI com séries e comparativos, previsão por regressão linear com ressalva, insights/copiloto/narrativa sem LLM, relatórios salvos e construtor de automações internas com cron e cooldown otimista | `20261217200000_intelligence_bi` | [técnica](./ETAPA-7-INTELIGENCIA-BI.md) · [relatório](./etapa-7-relatorio-final.md) |
| 8 | Unidades/filiais, cor da marca, **API pública v1 somente leitura** com chave scrypt + prefixo indexado, **rate limit por IP antes do scrypt (600/60 s) com `burnPasswordCheck`**, rate limit por chave (120/min), 401 genérico, escopos por recurso, `OPTIONS` sem `Access-Control-Allow-Origin`, `createApiKeyAction` transacional com `SELECT … FOR UPDATE` e limite de chaves por plano; importação CSV limitada a 512 KB/500 linhas com validação por linha e duplicidades ignoradas | `20261217230000_multiunit_api_ux`, `20261217233000_api_key_prefix_index` | [técnica](./ETAPA-8-MULTIUNIDADE-API-UX.md) · [relatório](./etapa-8-relatorio-final.md) |
| 9 | Catálogo único de planos/limites, página de plano/consumo, governança de IA (disponibilidade, perfis, 12 agentes e métricas), schema Zod compartilhado, paginação de CRM/Compras/Equipe/Admin, índices de escala; **`POST /api/ai/autonomous/schedules` exige gestor**, `runDueSchedules` **desativa agendamentos antigos de não-gestores** (`enabled: false`, `lastStatus: CANCELLED`) sem executá-los, e o engine de agentes **falha fechado (`NO_AGENT_AVAILABLE`)** quando não há agente disponível, sem forçar o agente `gestao` nem ignorar overrides | `20261217234500_ecosystem_scale_indexes` | [técnica](./ETAPA-9-ECOSSISTEMA-ESCALA.md) · [relatório](./etapa-9-relatorio-final.md) |

## 6. Migrations e banco de dados

### 6.1 Migrations do repositório

| Migration | Etapa | Natureza | Validação |
|---|---|---|---|
| `20261217100000_ai_health_alert_dedupe` | 4 | Aditiva (tabela `AiHealthAlert`, único `(companyId, kind)` e índice `(companyId, lastEmittedAt)`) | PostgreSQL 18.7 descartável + PGlite |
| `20261217150000_business_management` | 5 | Aditiva (tabelas/enums/índices da gestão) | PostgreSQL 18.7 descartável + PGlite |
| `20261217180000_whatsapp_commercial` | 6 | Aditiva (contatos, conversas, mensagens, contas, FKs compostas) | PostgreSQL 18.7 descartável + PGlite |
| `20261217200000_intelligence_bi` | 7 | Aditiva (relatórios, regras, disparos, FKs de membership) | PostgreSQL 18.7 descartável + PGlite |
| `20261217230000_multiunit_api_ux` | 8 | Aditiva (unidades, chaves de API, enum de escopos, colunas) | PostgreSQL 18.7 descartável + PGlite |
| `20261217233000_api_key_prefix_index` | 8 | Aditiva (índice de prefixo) | PostgreSQL 18.7 descartável + PGlite |
| `20261217234500_ecosystem_scale_indexes` | 9 | Aditiva (3 índices) | PostgreSQL 18.7 descartável + PGlite |

- Total no repositório: **27 migrations** (20 de `main` + as 7 aditivas das Etapas 4–9); todas aplicadas em PGlite (67 tabelas, 257 índices, 175 FKs, 40 enums) e conferidas no catálogo do PostgreSQL descartável. Os índices `ApiKey_companyId_active_idx`, `CrmOpportunity_companyId_updatedAt_idx` e `CustomerTagLink_companyId_createdAt_idx` e a tabela `AiHealthAlert` foram confirmados.
- Nenhuma migration contém `DROP`, `TRUNCATE` ou exclusão de dados; os contratos são verificados em `tests/tenant-integrity-migrations.test.ts` (incluindo a deduplicação da Etapa 4 e os índices da Etapa 9).
- **Nenhuma migration foi aplicada em Production** e **nenhuma foi aplicada no Neon sandbox** (o portão `scripts/sandbox-db-check.mjs` aponta para um banco com 8 empresas reais e retorna exit 3).

### 6.2 Auditoria somente leitura de `_prisma_migrations` em Production (Neon)

Consulta feita com helpers locais somente leitura (sem imprimir connection strings; variáveis temporárias apagadas ao final):

- **20 registros** em `_prisma_migrations`, correspondendo exatamente às 20 migrations de `main`.
- **12 registros com `steps = 0`** (baseline por `prisma migrate resolve --applied`, agrupados em `2026-12-15T14:17:24.514Z` e `14:17:36.328Z`), sem aplicação real de SQL; os 8 restantes foram aplicados normalmente.
- **Schema real × `main`:** comparação de catálogo (tabelas, colunas, índices, FKs, enums) resultou em **`NO DIFF`**.
- **Schema real × Etapa 9:** o diff mostra exatamente as **7 migrations aditivas ausentes** (seção 6.1) — nenhuma divergência além delas.
- **Checksum divergente (atenção):** `20261215150000_pix_reconciliation_cursor` está registrado em Production com checksum `da6d5ec581e8…` (arquivo com CRLF da cópia local), enquanto o blob versionado em `main` (LF) tem checksum `dee0c95e52b4…`. As demais 19 batem com o blob LF. Há risco de o `prisma migrate deploy` acusar "migration modified after it was applied" ao encontrar esse registro.
- **Recomendação para a janela autorizada (não executada agora):** antes do deploy, validar o comportamento do `prisma migrate deploy` sobre uma **cópia** do schema de Production (ex.: branch Neon autorizada) com o mesmo `_prisma_migrations`; não editar `_prisma_migrations` manualmente em Production; decidir com a equipe responsável a regularização do registro (ex.: procedimento oficial do Prisma em ambiente autorizado, com backup/PITR). Nenhuma escrita foi feita agora.

## 7. Segurança, isolamento e auditoria

### 7.1 Auditoria de segurança das Etapas 6–9 e correções aplicadas

| # | Achado | Severidade | Correção aplicada |
|---|---|---|---|
| 1 | E4: `GET /api/ai/health` emitia alertas (escrita em método de leitura) | Alto | GET somente leitura; emissão movida para o cron autenticado com deduplicação atômica (`AiHealthAlert`, `ON CONFLICT`/transação + cooldown por empresa), segura para instâncias serverless simultâneas |
| 2 | E5: upload confiava em extensão/MIME do cliente | Alto | Validação de magic bytes (PDF, PNG, JPEG, WebP, DOCX, XLSX), OOXML como ZIP válido com componentes internos, limites contra ZIP bombs e rejeição de caminhos maliciosos; download autenticado, `attachment`, `nosniff` e nome seguro |
| 3 | E6: webhook sem rate limit e sem validação do campo `object`; logs podiam expor dados | Alto | Rate limit por IP (300/60 s) com 429 e `retry-after`; `object` obrigatório `whatsapp_business_account`; envelope máximo 1 MB em bytes UTF-8; `challenge` por regex; logs só com `errorName`/ids; conversa atualizada somente após `whatsappMessage.create`; ações de conversa exigem responsável ou gestor |
| 4 | E8: API pública expunha custo de scrypt sem rate limit por IP; `OPTIONS` sugeria CORS permissivo; limite de chaves sujeito a corrida | Alto | Rate limit por IP antes do scrypt (600/60 s) e `burnPasswordCheck` quando nada valida; `OPTIONS` sem `Access-Control-Allow-Origin`; `createApiKeyAction` transacional com lock `FOR UPDATE` combinado ao limite do plano |
| 5 | E9: `POST /api/ai/autonomous/schedules` sem exigir gestor; engine de agentes forçava o agente `gestao` ignorando overrides quando nenhum agente estava disponível | Alto | Rota exige `isManager` (403); engine falha fechado com `NO_AGENT_AVAILABLE` propagado a `AgentEngineFailure`/`AiErrorCode`/`AiCompletionFailure`, mapeado para 403 no chat e tratado no WhatsApp |

- **Preservado e reconfirmado como correto:** assinatura `x-hub-signature-256` em tempo constante; token de acesso AES-256-GCM com AAD; verify token persistido apenas como hash; falha explícita sem credenciais Meta; chaves de API localizadas por prefixo e validadas com scrypt (token em claro nunca armazenado/comparado); 401 genérico para chave inválida/revogada; escopos por recurso; `companyId` sempre da chave/sessão; importação CSV com limites e validação por linha; automações de BI apenas internas com trava otimista; cron autenticado; FKs compostas e testes multiempresa das Etapas 5–9.

### 7.2 Achados residuais documentados (baixos; não bloqueiam a revisão)

- **E6 — verify token como SHA-256 sem sal:** o hash global indexado permite lookup por `verify_token`; o token deve ter alta entropia (recomendado ≥ 200 bits) e nunca é exposto. Mitigação futura opcional: HMAC com pepper de ambiente.
- **E7 — auditoria de disparo automático:** `runBiAutomations` registra `actorUserId: rule.createdById`, o que pode atribuir ao criador da regra uma execução automática do cron; `action: "bi.automation_triggered"` e o metadata identificam a origem. Evolução recomendada: ator de sistema/nulo para disparos automáticos.
- **E8 — candidatos por prefixo:** a autenticação percorre até 10 chaves com o mesmo prefixo; o limite de 20 chaves ativas por plano e o 401 genérico tornam a colisão improvável e não explorável. Evolução: ampliar o prefixo aleatório se o limite crescer.
- **E8 — importação CSV:** a action valida a extensão `.csv`; o conteúdo é interpretado como texto e validado linha a linha (≤ 512 KB, ≤ 500 linhas), sem execução. Validação de magic bytes não se aplica a CSV; contentType pode ser conferido como defesa em profundidade.
- **E9 — fallback de plano:** `resolvePlan(...) ?? CURRENT_PLAN` em `configuracoes/api/actions.ts` concede limites ao código desconhecido; há um único plano hoje, impacto baixo. Evolução: falhar fechado quando o catálogo tiver múltiplos planos.

### 7.3 Controles permanentes

- **Identidade sempre da sessão:** escritas usam `companyId`/`userId` da sessão; nenhuma action aceita `companyId` de formulário/query. Testes de isolamento cobrem as Etapas 5–9.
- **Permissões no servidor:** `requireManager`/`requirePlatformAdmin`/`requireModule`, assinatura ativa e módulo liberado; `PATCH /api/ai/agents`, API pública e rotas autônomas validam autenticação/autorização antes de consultar o banco.
- **Multiempresa no banco:** FKs compostas `(companyId, …)`, índices únicos por empresa e contratos SQL testados; bloqueios cruzados comprovados em PostgreSQL isolado nas Etapas 5–9.
- **Auditoria append-only:** eventos de unidades, chaves, importação, IA, documentos, WhatsApp, BI e governança, sempre sem token/hash/senha/prompt/resposta/dados pessoais.
- **Segredos:** nenhum segredo foi impresso, commitado ou alterado; `scripts/unlock-account.ts` nunca entrou no histórico; `envcheck` temporários apagados.
- **Superfície pública:** `robots.ts` bloqueia rotas administrativas/API; respostas sensíveis usam `Cache-Control: no-store`; operações financeiras seguem exigindo confirmação e as proibidas para IA permanecem bloqueadas.

### 7.4 Revisão funcional final das Etapas 4–9 e correções

Revisão somente leitura de código e testes em E9 sobre `main` confirmou 4 problemas acionáveis, todos corrigidos nas branches de origem e propagados por rebase:

| # | Etapa | Problema | Correção |
|---|---|---|---|
| 1 | 6 | `sendWhatsAppMessageAction` só exigia o módulo `WHATSAPP`; um funcionário podia enviar mensagem em conversa em atendimento por outro membro | A action verifica `assignedToId` (consulta em `companyId`): funcionário bloqueado com mensagem de erro, gestor liberado; testes em `tests/whatsapp-routes-actions.test.ts` (commit `05333cf`) |
| 2 | 6 | `generateWhatsAppAiReply` chamava o provedor direto, sem respeitar `AiSettings.enabled`/módulo `IA` nem contabilizar a cota mensal | Governança (`AiSettings.enabled`, módulo `IA`) e reserva atômica de cota (`AiUsage` + `CompanySettings.aiMonthlyLimit`, `$transaction`), com devolução em falha/exceção do provedor; testes em `tests/whatsapp-service.test.ts` (commit `05333cf`) |
| 3 | 6 | Limite do webhook (`rawBody.length`) media unidades UTF-16, não bytes | Passou a usar `Buffer.byteLength(rawBody, "utf8")`; teste com payload multibyte `€` acima de 1 MB (commit `05333cf`) |
| 4 | 9 | `runDueSchedules` reconstruía o contexto do `membership.role`; agendamentos antigos de `FUNCIONARIO` continuariam executando pelo cron | Agendamento de não-gestor é desativado (`enabled: false`, `lastStatus: "CANCELLED"`, `lastError`) sem executar; teste em `tests/ai-production-reliability.test.ts` (commit `5ec2628`) |

Documentação das etapas atualizada em `ee85375` (E6) e `c3b743a` (E9). Contagens finais: E6 56/796; E7 59/827; E8 63/894; E9 66/921.

## 8. Bugs conhecidos, limitações e riscos residuais

- **Nenhum bug funcional conhecido em aberto** no código entregue. As suítes das seis etapas passam no topo da pilha (66 arquivos / 921 testes) e todos os checks locais foram aprovados.
- **Etapa 4:** custos estimados permanecem `null` até tarifas por 1M de tokens serem configuradas (decisão intencional); circuit breaker/semáforo são em memória por instância serverless, não compartilhados entre réplicas; o cron da Vercel é o único acionador da recuperação/expiração e da emissão de alertas de saúde; sem cron, os locks só são reconciliados na execução seguinte.
- **Etapa 5:** documentos são guardados em `Bytes` no PostgreSQL e o crescimento de armazenamento deve ser monitorado; `serverActions.bodySizeLimit` global é 12 MB (limite de 10 MB aplicado na action de documentos); a baixa de lançamento é definitiva pela UI (sem estorno/reabertura nesta etapa).
- **Etapa 6:** rate limit de respostas automáticas é por empresa (30 respostas/5 min), não por contato; respostas de IA no WhatsApp não têm ferramentas/acesso a dados internos por decisão de segurança; a resposta automática compartilha a cota mensal de IA da empresa com o orquestrador; o webhook depende das variáveis `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY` e `WHATSAPP_GRAPH_VERSION` (sem elas, falha fechado).
- **Etapa 7:** previsão é regressão linear simples sobre até 6 meses de receita concluída, sem sazonalidade/campanhas; o cron avalia até 200 regras ativas por execução; automações só rodam quando o cron é chamado.
- **Etapa 8:** scrypt tem custo de CPU por requisição, mitigado por rate limit por IP e por chave; a importação CSV é síncrona (512 KB/500 linhas); candidatos por prefixo limitados a 10 (ver 7.2).
- **Etapa 9:** paginação por `offset`/`limit` atende o volume atual, mas volumes muito maiores podem exigir cursor; o catálogo contempla apenas o plano único vigente; `resolvePlan` avisa quando o código da assinatura é desconhecido, sem fallback silencioso.
- **Infra:** o plano Vercel Hobby não permite uso comercial e limita o cron a 1x/dia (OP-09); o Neon sandbox não pode ser usado para testes de integração por conter dados reais; não há teste de carga real.

## 9. Bloqueios externos e decisões pendentes

| Bloqueio | Impacto | Referência |
|---|---|---|
| Conta Meta/WhatsApp Business, App Secret e access token reais | Envio/recebimento real e validação do webhook não executados; a tela informa indisponibilidade e nada é simulado | Etapa 6, seção 13; `docs/PENDENCIAS-OPERACIONAIS.md` |
| Credenciais/flags reais do Mercado Pago e autorização para cobrança | Cobrança real não validada; o Mercado Pago não foi alterado. Pagamento automático foi validado por testes com sandbox/mocks, não por cobrança real | OP-06/OP-17 |
| Gmail/OAuth e SMTP alternativo em Production | Envio/validação real de e-mail pendente de credencial/decisão | OP-01/OP-02/OP-16 |
| IA em Production (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`) | Provedor real não validado em ambiente real; testes usam mocks | OP-05 |
| Dados legais, suporte real e revisão jurídica/LGPD | Pendente de decisão humana | OP-04/OP-07/OP-08 |
| Plano Vercel (uso comercial e cron) | Limitação operacional do cron e da licença Hobby | OP-09 |
| Marketplace externo de integrações/agentes | Sem provedores reais/credenciais/decisão de produto; não foi criada vitrine simulada | Etapa 9, seção 9 |
| Planos múltiplos, cupons, faturas e cobrança por plano no Mercado Pago | Depende de precificação e autorização para alterar o Mercado Pago | Etapa 9, seção 9 |
| Teste de carga real | Sem ambiente dedicado; permanecem apenas benchmarks locais | `docs/RELATORIO-PROGRESSO-MISSAO2.md` |
| Revisão/merge humano e backlog de PRs antigos | Nenhum merge foi feito; PRs #50–#56 e o backlog (OP-10, issue #1) seguem aguardando decisão | GitHub |
| Validação autenticada do Preview e isolação comprovada | Previews sob Deployment Protection; isolamento do banco de Preview não comprovável pela CLI | Seção 10 |
| Checksum de `_prisma_migrations` em Production | Risco de "modified after applied" no `migrate deploy` para `20261215150000_pix_reconciliation_cursor` | Seção 6.2 |
| Snapshot de Production | Criar/restaurar/excluir snapshot de Production exige autorização específica do proprietário | Missão |

## 10. O que NÃO foi validado em Production / Preview autenticado

- **Production:** nenhuma etapa acessou para escrita, implantou, promoveu ou alterou Production; nenhuma migration, variável, credencial ou dado de Production foi tocado; nenhum dado real foi excluído. A única interação foi a auditoria **somente leitura** de catálogo/`_prisma_migrations` (seção 6.2).
- **Isolação do Preview — NÃO COMPROVADA:**
  - `DATABASE_URL` de Preview é variável sensível na Vercel e não é legível pela CLI;
  - o Neon sandbox `green-cloud-51888815` contém **8 empresas e 10 usuários** (dados reais) e o portão `scripts/sandbox-db-check.mjs` recusa rodar (exit 3);
  - a branch Neon `preview-manageone-pr5-20261215`, no projeto `patient-dew`, tem **1 empresa, 1 usuário, 16 migrations e 32 tabelas** (ou seja, não corresponde ao schema das Etapas 4–9);
  - a documentação existente afirma Preview → sandbox, o que não pôde ser confirmado pela CLI.
  - **Consequência:** por regra da missão, **não foi executado nenhum teste de escrita** nos Previews. Nenhuma dessas constatações comprova isolação; a confirmação exige ação do proprietário (verificar no console Vercel/Neon a qual banco/branch o Preview aponta) antes de qualquer validação funcional com escrita.
- **Previews finais (target `preview`, sem `--prod`):** todos `READY`; gerados com `vercel deploy --yes` e `.vercelignore` temporário excluindo `scripts/unlock-account.ts` (removido ao final). Verificação HTTP sem autenticação em 2026-12-17:

| Etapa | Cabeçalho | Deploy | URL | `/login`, `/painel`, `/api/health` |
|---|---|---|---|---|
| 4 | `07236cc` | `manageone-pmr8pz406` | https://manageone-pmr8pz406-menu-flow1.vercel.app | 302 → `vercel.com/sso-api` (Deployment Protection) |
| 5 | `e864a55` | `manageone-klayhm7ev` | https://manageone-klayhm7ev-menu-flow1.vercel.app | 302 → `vercel.com/sso-api` |
| 6 | `ee85375` | `manageone-366zp5zax` | https://manageone-366zp5zax-menu-flow1.vercel.app | 302 → `vercel.com/sso-api` |
| 7 | `a3e0120` | `manageone-glkfzq2tg` | https://manageone-glkfzq2tg-menu-flow1.vercel.app | 302 → `vercel.com/sso-api` |
| 8 | `a8d6ae7` | `manageone-9nem59615` | https://manageone-9nem59615-menu-flow1.vercel.app | 302 → `vercel.com/sso-api` |
| 9 | `c3b743a` | `manageone-ormvoe2w3` | https://manageone-ormvoe2w3-menu-flow1.vercel.app | 302 → `vercel.com/sso-api` |

- **Preview autenticado (bloqueio registrado):** a validação funcional autenticada **não foi executada** por causa da Deployment Protection, que exige sessão legítima do proprietário; o SSO não foi contornado. Não foram validados manualmente:
  - Etapa 4: aba "Saúde da IA", circuit breaker, recuperação e cron em ambiente real.
  - Etapa 5: criar/baixar lançamento, mover oportunidade até `GANHO`, receber pedido e conferir estoque, upload/download de documento (incluindo rejeição de arquivo forjado), RH com gestor e funcionário.
  - Etapa 6: cadastrar conta, enviar/receber mensagens, automações, IA e pausa ao assumir atendimento, encerrar/reabrir conversa.
  - Etapa 7: troca de período, previsão/R² e ressalva, salvar/abrir/remover relatório, criar/pausar/remover regra e conferir histórico após cron autenticado.
  - Etapa 8: criar/ativar/desativar/padrão/remover unidade, vincular membro, cor da marca, criar/copiar/revogar chave, chamadas reais à API pública e importação de CSV.
  - Etapa 9: `/configuracoes/plano`, governança de IA (`/configuracoes/ia`), avisos em `/assinatura`, paginação/filtros de `/crm`, `/compras`, `/equipe` e `/admin`, e chamadas reais ao `PATCH /api/ai/agents`.
  - **Acesso mínimo necessário para destravar:** sessão de um usuário gestor e de um funcionário de uma empresa de teste em um banco de Preview comprovadamente isolado (ou autorização expressa do proprietário para uso da conta dele), sem compartilhamento de senha/segredo em chat.
- **Integração real com Neon:** não executada; o portão de segurança bloqueia o banco com dados reais e a validação usou PostgreSQL descartável.
- **Serviços externos reais:** nenhuma cobrança real no Mercado Pago, nenhum envio/recebimento real de WhatsApp, nenhum e-mail real, nenhuma chamada real ao provedor de IA em Production, nenhuma campanha/mensagem real.
- **Carga e performance:** nenhum teste de carga real; apenas benchmarks locais e otimizações cobertas por testes.
- **Visual/UX:** não houve inspeção visual autenticada de layout, responsividade, contraste ou estados de erro em navegador; a verificação foi por testes, typecheck, lint e build.
- **Migrations:** nenhuma foi aplicada em Production ou no Neon; a única aplicação real foi em PostgreSQL descartável local, descartado após a conferência.

## 11. Checklist consolidado da auditoria global

| # | Item | Estado | Evidência |
|---|---|---|---|
| 1 | Seis etapas com branch/PR próprio e sem merge | Atendido | PRs #50–#55, todos OPEN |
| 2 | Pilha linear e ordem de merge documentada | Atendido | Ancestralidade confirmada; seção 3 |
| 3 | `main` não alterada em nenhuma etapa | Atendido | PRs com base `main`, sem merge; `main` local intocada (`c04cac5`) |
| 4 | `scripts/unlock-account.ts` fora de todos os commits | Atendido | Histórico do Git sem o arquivo |
| 5 | Relatório de 15 seções e checklist de 26 itens por etapa | Atendido | Documentos das Etapas 4–9 |
| 6 | Checklists sem item Pendente/Parcial/Bloqueado | Atendido | Verificação textual nos seis relatórios |
| 7 | Suíte completa no topo da pilha | Atendido | 66 arquivos / 921 testes |
| 8 | Typecheck, lint, prisma validate/generate e build | Atendido | Seção 4 |
| 9 | Auditoria de dependências de nível alto | Atendido | `npm audit --audit-level=high`: 0 vulnerabilidades |
| 10 | `validate` verde em todos os PRs | Atendido | Seção 2 e 4 |
| 11 | CodeQL/Analyze verdes e alertas abertos consultados | Atendido | Seção 2 e 4 |
| 12 | Sem supressão de alertas CodeQL | Atendido | Correções estruturais (HMAC, scrypt/prefixo, rate limits, autorização) |
| 13 | Migrations aditivas e sem comandos destrutivos | Atendido | Contratos SQL; 27 migrations |
| 14 | Migrations aplicadas em banco isolado/descartável | Atendido | PostgreSQL descartável (`initdb`) e PGlite; 27 migrations |
| 15 | Nenhuma migration em Production/Neon | Atendido | Seção 6.2 e 10 |
| 16 | Isolamento por `companyId` da sessão | Atendido | Testes das Etapas 5–9 e FKs compostas |
| 17 | Permissões e guardas no servidor | Atendido | `requireManager`/`requireModule`/admin, gestor em schedules (rota e execução) |
| 18 | Auditoria sem dados sensíveis | Atendido | Testes de actions/rotas |
| 19 | API pública somente leitura e autenticada por chave | Atendido | Etapa 8, testes da rota/serviço, rate limit por IP e por chave |
| 20 | Governança de IA operável e sem controles fictícios | Atendido | Etapa 9, testes das actions; IA do WhatsApp respeita governança/cota |
| 21 | Sem funcionalidades simuladas ou botões vazios | Atendido | Revisão de código e documentação de bloqueios |
| 22 | Mercado Pago não alterado | Atendido | Seção 9 e relatórios |
| 23 | Serviços pagos não contratados | Atendido | Escopo das etapas |
| 24 | Preview de cada etapa gerado sem `--prod` | Atendido | Tabela na seção 10 |
| 25 | Bloqueios externos e não validados registrados | Atendido | Seções 8–10 |
| 26 | Estado final e próximos passos para revisão humana | Atendido | Seções 1, 3 e 12 |
| 27 | Etapa 4: saúde somente leitura e alerta deduplicado no PostgreSQL | Atendido | `AiHealthAlert`, migration `20261217100000_ai_health_alert_dedupe`, testes; docs em `07236cc` |
| 28 | Etapa 4: documentação corrigida e propagada por rebase | Atendido | Patches das etapas idênticos antes/depois; blob dos docs igual em E5→E9 |
| 29 | Etapa 5: validação por magic bytes/OOXML e proteção a ZIP bomb/path traversal | Atendido | `validateDocumentContent`, testes de upload |
| 30 | Etapas 6–9: achados críticos/altos corrigidos com testes de regressão | Atendido | Seção 7.1 |
| 31 | Revisão funcional final: 4 achados corrigidos | Atendido | Seção 7.4 |
| 32 | Achados residuais baixos documentados | Atendido | Seção 7.2 |
| 33 | Auditoria Neon de migrations somente leitura registrada | Atendido | Seção 6.2 (20 registros, 12 baseline, checksum a tratar) |

## 12. Plano de integração, backup e rollback

> **Nada nesta seção foi executado.** Serve como roteiro para a janela de integração autorizada pelo proprietário. Sem autorização específica, não criar/restaurar/excluir snapshots de Production, não aplicar migrations em Production, não fazer merge nem deploy manual em Production.

### 12.1 Pré-requisitos (somente leitura / autorização)

1. Autorização escrita do proprietário para a janela (merge sequencial, `migrate deploy` em Production e, se aplicável, snapshot/branch de backup).
2. Confirmar no console Neon a **retenção de PITR/histórico** do projeto de Production e, com autorização específica, criar um ponto de backup (branch/snapshot) imediatamente antes da janela.
3. Confirmar o deployment de Production atual (`main` `c04cac5` → `manageone-7s1f4ulel`, READY) como alvo de rollback do Vercel.
4. Tratar o achado de checksum de `20261215150000_pix_reconciliation_cursor` (seção 6.2) em cópia/branch autorizada antes de tocar Production.
5. Resolver a isolação do Preview (seção 10) se a validação funcional autenticada for exigida antes do merge.

### 12.2 Ordem sequencial (sem atalhos)

| Passo | PR | Migration aplicada | Verificação pós-passo |
|---|---|---|---|
| 1 | #50 (`07236cc`) | `20261217100000_ai_health_alert_dedupe` | `prisma migrate status`; tabela `AiHealthAlert` com unique `(companyId, kind)`; `/api/health` e `/login` |
| 2 | #51 (`e864a55`) | `20261217150000_business_management` | `migrate status`; tabelas/FKs da gestão; smoke das rotas de gestão |
| 3 | #52 (`ee85375`) | `20261217180000_whatsapp_commercial` | `migrate status`; tabelas do WhatsApp; webhook sem `WHATSAPP_APP_SECRET` responde 503 |
| 4 | #53 (`a3e0120`) | `20261217200000_intelligence_bi` | `migrate status`; tabelas de BI; cron autenticado com `CRON_SECRET` |
| 5 | #54 (`a8d6ae7`) | `20261217230000_multiunit_api_ux`, `20261217233000_api_key_prefix_index` | `migrate status`; índices de API; API pública sem chave retorna 401 genérico |
| 6 | #55 (`c3b743a`) | `20261217234500_ecosystem_scale_indexes` | `migrate status`; 3 índices de escala; `/configuracoes/plano` e `/configuracoes/ia` para gestor |
| 7 | #56 (rebased) | — | Rebasing de #56 para `main` (ou troca de base) após #55; diff contém somente `docs/auditoria-global-etapas4-9-20261217.md` |

- Em cada passo: revisão humana → merge do PR (pelo responsável autorizado) → `prisma migrate deploy` **somente** no ambiente autorizado (nunca `migrate reset`, `db push` ou edição de `_prisma_migrations`) → promoção/deploy pelo fluxo normal da Vercel (sem deploy manual) → smoke test → registrar evidências. Em caso de falha, parar antes do próximo passo.
- Após cada merge em `main`, rebasear (ou trocar a base de) o PR seguinte para manter a cadeia limpa e reexecutar `validate`/CodeQL.

### 12.3 Backup e rollback

- **Backup:** PITR/histórico do Neon conforme retenção vigente (confirmar janela no console; branco/ponto de backup criado só com autorização específica) + branch de backup atualizada autorizada. Nenhum snapshot foi criado ou restaurado nesta missão.
- **Rollback de aplicação:** Instant Rollback da Vercel para o deployment de Production anterior (`manageone-7s1f4ulel`, `main` `c04cac5`), ou redeploy do commit anterior via fluxo normal. Sem deploy manual em Production.
- **Rollback de banco:** as migrations são **aditivas**; em rollback de código, **manter tabelas, índices e os registros em `_prisma_migrations`** (o código anterior simplesmente deixa de usá-los; não há dados órfãos que impeçam o funcionamento). Não executar `DROP`, `TRUNCATE`, `migrate reset` ou edição manual de `_prisma_migrations`. Restauração de PITR/snapshot, se necessária, exige autorização específica e é o último recurso.
- **Critério de parada:** erro de migration, checksum divergente não resolvido, falha de smoke test ou regressão de health check → interromper a sequência, manter o último estado estável e reverter com o plano acima.

## 13. Recomendações e próximos passos

1. **Revisar e promover na ordem:** #50 → #51 → #52 → #53 → #54 → #55 (e depois #56), com autorização explícita. Não fazer merge automático.
2. **Migrations:** seguir o plano da seção 12; aplicar com `prisma migrate deploy` no ambiente autorizado, nunca `migrate reset`/`db push`. Conferir `AiHealthAlert` e os índices das Etapas 4 e 9 e as FKs compostas das Etapas 5–9 após a aplicação. Tratar o checksum de `20261215150000_pix_reconciliation_cursor` em cópia autorizada antes de Production.
3. **Isolação do Preview e validação autenticada:** confirmar no console qual banco/branch o Preview usa; somente com isolação comprovada e sessão legítima do proprietário (ou empresa de teste), executar os fluxos listados na seção 10, incluindo chamadas reais à API pública, `PATCH /api/ai/agents` e cron autenticado.
4. **Credenciais e decisões:** tratar os bloqueios da seção 9 em `docs/PENDENCIAS-OPERACIONAIS.md` (Meta/WhatsApp, Mercado Pago real, Gmail/SMTP, IA, dados legais, plano Vercel) antes de prometer envio real, cobrança real ou uso comercial.
5. **Achados residuais:** em iteração futura, avaliar ator de sistema na auditoria de automações de BI, HMAC com pepper no verify token do WhatsApp, ampliação do prefixo aleatório das chaves de API, validação de contentType na importação CSV e falha fechada no fallback de plano desconhecido.
6. **Monitoramento:** manter o cron ativo e acompanhar `providerFailures`, circuit breaker, `staleLocks`, `failedSchedules`, uso de armazenamento de documentos e rate limits após eventual deploy.
7. **Escala:** se o volume crescer, avaliar paginação por cursor, revisão do lote do cron (200 regras) e teste de carga em ambiente dedicado.
8. **Backlog:** a issue #1 (release readiness) e os PRs antigos continuam aguardando decisão humana; não fazem parte do escopo das Etapas 4–9 e não foram alterados nesta auditoria. Documentos gerais com referências antigas a "26 migrations" (`docs/BACKUP-RECUPERACAO.md`, `docs/PREVIEW.md`, `docs/VALIDACAO-FUNCIONAL-PREVIEW.md`, `docs/etapa-5-relatorio-final.md`) devem ser alinhados a 27 migrations na revisão de merge ou em PR documental próprio.

## 14. Conclusão

As Etapas 4–9 entregam, em pilha linear e sem merge, confiabilidade da IA com alertas deduplicados no banco, gestão empresarial com uploads validados por conteúdo real, WhatsApp com webhook endurecido e IA sob governança/cota, inteligência/BI, multiunidades/API pública/importação com rate limits e transações, e planos/governança de IA com autonomia fail-closed — **921 testes** passando no topo, checks locais e do GitHub aprovados, migrations aditivas validadas em PostgreSQL descartável. Nenhuma operação foi executada em Production e nenhum dado real foi alterado.

**Classificação: APROVADO COM RESSALVAS** — pronto para revisão humana e merge sequencial mediante autorização explícita; a isolação e a validação autenticada dos Previews seguem não comprovadas, o checksum de `_prisma_migrations` em Production precisa ser tratado na janela autorizada e os bloqueios externos da seção 9 permanecem pendentes.
