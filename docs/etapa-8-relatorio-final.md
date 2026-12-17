# Etapa 8 — Relatório final (multiunidades, personalização, API pública v1, import/export e UX)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-multiunit-api-ux` (a partir de `feature/manage-one-intelligence-bi`, Etapa 7; não de `main`)
- **Dependência:** Etapas 4 (PR #50), 5 (PR #51), 6 (PR #52) e 7 (PR #53) ainda abertas, sem merge; esta etapa não altera a `main`.
- **Escopo:** estrutura de unidades/filiais, vínculo de membros, personalização da marca, API pública versionada somente leitura com escopos, importação CSV, revisão de estados de UX, permissões, auditoria, integridade multiempresa, migrations aditivas, testes e documentação.
- **Documentação técnica:** [`docs/ETAPA-8-MULTIUNIDADE-API-UX.md`](./ETAPA-8-MULTIUNIDADE-API-UX.md)
- **Auditoria inicial:** [`docs/etapa-8-auditoria-inicial.md`](./etapa-8-auditoria-inicial.md)

## 1. Diagnóstico inicial

A auditoria em `etapa-8-auditoria-inicial.md` confirmou que já existiam exportação CSV (`/relatorios/exportar`, `buildCsv`), estados globais de carregamento/erro/404, componentes de formulário/feedback, `consumeRateLimit`, helpers de tokens, auditoria append-only, permissões por servidor e o padrão de FKs compostas `(companyId, …)`. Faltavam: qualquer hierarquia de unidades/filiais, vínculo de membros a unidade, identidade visual da empresa no painel, API pública e gestão de chaves, importação CSV e testes/contrato SQL correspondentes (achados B1–B10).

## 2. Funcionalidades criadas

| Área | Entregue |
|---|---|
| Unidades/filiais | Modelo `Unit` com `code` único por empresa (2–20 caracteres, maiúsculo `[A-Z0-9-]+`), contato/endereço/cidade/UF, ativa e padrão; índice parcial único `Unit_companyId_default_key` (`WHERE "isDefault" = true`) garantindo no máximo uma padrão por empresa; `Membership.unitId` opcional com FK composta `(companyId, unitId)` (`NoAction`). |
| Tela `/configuracoes/unidades` | Leitura para membros ativos; gestor cria unidade, ativa/desativa, define padrão (ativa obrigatória, limpa a padrão anterior em transação), remove (desvincula membros da empresa em transação) e vincula membros; confirmações antes de remover; estados vazios e tabela com rolagem. |
| Personalização | `CompanySettings.brandColor` (hex `#RRGGBB`, vazio remove) em `/configuracoes`; avatar da empresa no `AppShell` usa a cor da marca com texto legível por luminância (`readableTextOn`); nome da unidade do membro aparece no subtítulo do shell. |
| API pública v1 | `ApiKey` com hash lento scrypt (`keyHash @unique`), prefixo indexado de 24 caracteres para chaves novas (`moc_live_…`, com busca retrocompatível pelo prefixo legado de 16), escopos (`ApiScope`: clientes, agendamentos, orçamentos, ordens, produtos, resumo), ativo, `lastUsedAt`, `revokedAt` e criador com FK de membership `(companyId, createdById)`. |
| Tela `/configuracoes/api` | Restrita a gestor: cria chave com nome e escopos (limite de 20 ativas por empresa), exibe o token uma única vez com aviso e botão de copiar (fallback manual em falha), lista prefixo/escopos/status/último uso/criador e revoga com confirmação; guia de uso da rota. |
| Rota pública | `GET /api/public/v1/[resource]` somente leitura para `customers`, `appointments`, `quotes`, `orders`, `products` e `summary`; `Authorization: Bearer`; empresa sempre da chave; `Cache-Control: no-store`. |
| Importação CSV | `/configuracoes/importar` restrita a gestor: upload `.csv` de clientes ou produtos (512 KB, 500 linhas), modelos para download, parser próprio com `;`/`,`, BOM, aspas duplas e quebras internas, erros por linha (até 50 + aviso de omissão), duplicidades ignoradas, entrada de estoque para saldo inicial e link para a exportação existente. |
| Auditoria e plataforma | Eventos `unit.created`, `unit.updated`, `unit.deleted`, `unit.member_assigned`, `api_key.created`, `api_key.revoked`, `data.imported`; card “Ferramentas da empresa” em `/configuracoes`; `/api` e `/configuracoes` bloqueados no `robots.ts`; sem nova `ModuleKey` ou variável de ambiente. |

## 3. Permissões e segurança

- `companyId` e `userId` vêm sempre da sessão; nenhum id de empresa é aceito de formulário ou query string (na API pública, `companyId` da URL é ignorado).
- `/configuracoes/unidades`: leitura com `requireActiveSubscription`; criar/ativar/desativar/definir padrão/remover/vincular exigem `requireManager`. `/configuracoes/api` e `/configuracoes/importar`: página e actions com `requireManager`.
- Toda escrita usa `where: { id, companyId }` ou `updateMany`/`deleteMany` com `companyId`; operações compostas (definir padrão, remover unidade, importar produto com saldo inicial) rodam em transação.
- API pública: token localizado por prefixo (novo de 24 ou legado de 16) e validado com scrypt + comparação em tempo constante; sem candidato há `burnPasswordCheck` para equalizar o custo; token inválido/inativo/revogado recebe `401` genérico; escopo ausente `403`; recurso desconhecido `404`; `limit` fora de 1–100 `400`; rate limit de 120 req/min por chave (`429` com `Retry-After`).
- **Correção do alerta CodeQL:** o primeiro commit acionou 1 alerta alto (`js/insufficient-password-hash`) porque o SHA-256 de `hashToken` era usado para a chave de API. A correção **não suprimiu** o alerta: as chaves passaram a usar o hash lento scrypt do helper de senhas existente, com busca por prefixo indexado e verificação em tempo constante; a migration incremental `20261217233000_api_key_prefix_index` cria o índice. O GitHub confirmou `CodeQL` verde e 0 alertas abertos no branch.
- Importação CSV valida extensão `.csv`, `Content-Type` permitido (defesa em profundidade; recusa `text/html`, `application/pdf` etc., aceita vazio/planilha do Windows) e usa os mesmos schemas das telas (`customerSchema`/`productSchema`) e `parseMoneyCents`; erros por linha não interrompem as válidas; nada existente é sobrescrito ou excluído; auditoria `data.imported` registra apenas tipo, contagens e número de erros — sem dados pessoais.
- Auditoria nunca recebe token, hash, senha ou dados pessoais.
- Nenhuma migration, variável, credencial ou dado foi alterado em Production; nenhuma operação externa foi executada.

## 4. Arquivos criados

- `prisma/migrations/20261217230000_multiunit_api_ux/migration.sql`
- `prisma/migrations/20261217233000_api_key_prefix_index/migration.sql`
- `src/lib/color.ts`, `src/lib/security/api-keys.ts`, `src/lib/validation/platform.ts`
- `src/lib/services/public-api.ts`, `src/lib/services/import.ts`
- `src/app/api/public/v1/[resource]/route.ts`
- `src/app/(app)/configuracoes/unidades/{page.tsx,actions.ts,unit-forms.tsx}`
- `src/app/(app)/configuracoes/api/{page.tsx,actions.ts,api-key-forms.tsx}`
- `src/app/(app)/configuracoes/importar/{page.tsx,actions.ts,import-form.tsx}`
- `tests/{platform-core.test.ts,import-service.test.ts,platform-actions.test.ts,public-api.test.ts}`
- `docs/etapa-8-auditoria-inicial.md`, `docs/ETAPA-8-MULTIUNIDADE-API-UX.md`, `docs/etapa-8-relatorio-final.md`

## 5. Arquivos modificados

- `prisma/schema.prisma` (enum `ApiScope`, modelos `Unit` e `ApiKey`, `CompanySettings.brandColor`, `Membership.unitId` e relações inversas)
- `src/lib/{action-state.ts,csv.ts,labels.ts}`, `src/lib/validation/operations.ts`
- `src/app/(app)/configuracoes/{page.tsx,actions.ts,company-form.tsx}`
- `src/app/(app)/layout.tsx`, `src/components/app-shell.tsx`, `src/app/robots.ts`
- `tests/{csv.test.ts,tenant-integrity-migrations.test.ts}`

## 6. Migration e integridade

- **Migration 1 (`20261217230000_multiunit_api_ux`):** enum `ApiScope`, colunas `CompanySettings.brandColor` e `Membership.unitId`, tabelas `Unit` e `ApiKey`, índices únicos `(companyId, id)`, `Unit_companyId_code_key`, `ApiKey_keyHash_key`, índice parcial único `Unit_companyId_default_key`, FK `Membership_companyId_unitId_tenant_fkey` e `ApiKey_companyId_createdById_membership_fkey`, FKs de empresa com `Cascade`; sem `DROP`, `TRUNCATE`, reset ou alteração de dados.
- **Migration 2 (`20261217233000_api_key_prefix_index`):** índice `ApiKey_keyPrefix_idx` para a busca por prefixo; aditiva, sem comandos destrutivos.
- Aplicadas com `prisma migrate deploy` em **PostgreSQL 18.7 isolado** (`manageone_staging` em WSL — 25 migrations) e verificadas com dados de teste próprios (removidos ao final):
  - tabelas, enum, colunas e índices presentes, com o predicado parcial `WHERE ("isDefault" = true)` e o índice `ApiKey_keyPrefix_idx`;
  - caminhos válidos aceitos (código repetido em outra empresa, vínculo de membro à unidade da própria empresa e chave criada por membro da empresa);
  - 6 bloqueios confirmados: membro vinculado a unidade de outra empresa, chave com criador sem vínculo na empresa, segunda unidade padrão na mesma empresa, código repetido na mesma empresa, hash de chave repetido e unidade com empresa inexistente;
  - várias unidades não padrão aceitas; remoção da empresa zerou unidades e chaves (`units_restantes=0`, `keys_restantes=0`).
- Contrato SQL coberto em `tests/tenant-integrity-migrations.test.ts` (2 testes novos da Etapa 8).
- Nenhum dado real foi tocado; nenhuma migration foi aplicada em Production ou no Neon sandbox.

## 7. Checklist de 26 itens

| # | Item | Estado | Onde foi verificado |
|---|---|---|---|
| 1 | Auditoria do existente antes de alterar código | Atendido | `docs/etapa-8-auditoria-inicial.md` |
| 2 | Reaproveitamento de exportação CSV, estados globais de UX, validações, auditoria, permissões e componentes existentes | Atendido | Código existente reutilizado; sem recriação de rotas |
| 3 | Modelo de unidade com código único por empresa e no máximo uma padrão (índice parcial) | Atendido | PostgreSQL isolado + contrato SQL |
| 4 | Vínculo de membros restrito a unidade da própria empresa | Atendido | PostgreSQL isolado (bloqueio cruzado) + testes de actions |
| 5 | Tela de unidades com criar/ativar/desativar/padrão/remover/vincular | Atendido | Local (testes de actions + typecheck + build) |
| 6 | Remoção de unidade desvincula membros da mesma empresa em transação | Atendido | Local (teste de action) + revisão de código |
| 7 | Personalização por `brandColor` hexadecimal validada, com remoção por campo vazio e contraste legível | Atendido | Local (`platform-core.test.ts` + build) |
| 8 | Cor da marca aplicada no avatar da empresa e unidade do membro no shell | Atendido | Local (typecheck + build) |
| 9 | Chaves de API com hash lento scrypt, prefixo indexado e token exibido uma única vez | Atendido | Local (testes puros/actions) + PostgreSQL isolado |
| 10 | Máximo de 20 chaves ativas por empresa e revogação com confirmação | Atendido | Local (testes de actions) |
| 11 | Criador da chave precisa ser membro da empresa | Atendido | PostgreSQL isolado (bloqueio cruzado) + contrato SQL |
| 12 | Autenticação `Bearer` com 401 genérico para token inexistente/inativo/revogado | Atendido | Local (testes da rota/serviço) |
| 13 | Escopo obrigatório por recurso (403 com `requiredScope`) e recurso desconhecido (404) | Atendido | Local (testes da rota) |
| 14 | `limit` padrão 50, aceito só de 1 a 100 (400) e rate limit 120/min por chave (429 + `Retry-After`) | Atendido | Local (testes da rota/serviço) |
| 15 | Empresa sempre da chave; `companyId` da URL ignorado; respostas `Cache-Control: no-store` | Atendido | Local (testes da rota/serviço) |
| 16 | `summary` usa relatório operacional e alertas com o `companyId` da chave | Atendido | Local (teste do serviço) |
| 17 | Importação CSV de clientes/produtos com limites de 512 KB e 500 linhas | Atendido | Local (testes do serviço e da action) |
| 18 | Parser CSV próprio com `;`/`,`, BOM, aspas duplas, quebras internas e recusa de aspas abertas | Atendido | Local (`csv.test.ts`) |
| 19 | Duplicidades ignoradas, erros por linha (até 50) e nenhum dado existente sobrescrito/excluído | Atendido | Local (testes do serviço) |
| 20 | Quantidade inicial de produto gera `StockMovement` de entrada na mesma transação | Atendido | Local (teste do serviço) |
| 21 | Importação, unidades e chaves restritas a `requireManager` no servidor; leitura de unidades para membros ativos | Atendido | Local (teste de guardas + typecheck) |
| 22 | Auditoria dos 7 eventos sem token, hash, senha ou dados pessoais | Atendido | Local (testes de actions) |
| 23 | Migrations aditivas (unidades/chaves + índice de prefixo) sem comandos destrutivos, testadas em banco isolado | Atendido | PostgreSQL 18.7 em WSL (`manageone_staging`) + contrato SQL |
| 24 | Testes automatizados novos e suíte completa sem regressões | Atendido | Local: 63 arquivos / 900 testes (4 arquivos novos + 2 estendidos nesta etapa; inclui regressão de prefixo 24/legado 16 e Content-Type do CSV) |
| 25 | Validações obrigatórias (test, typecheck, lint, prisma, build, audit) | Atendido | Local (seção 9) |
| 26 | Checks do GitHub (validate e CodeQL) no PR, documentação e Preview/bloqueios registrados | Atendido | GitHub Actions e Vercel (seções 10–13) |

## 8. Testes e resultados (local)

- **Suíte completa:** `npm test` → **63 arquivos, 900 testes passando** (eram 59/830 na Etapa 7; +70 testes, incluindo os 3 testes de regressão da rodada de correções: candidatos de prefixo 24/16 em `platform-core.test.ts`, chave legada aceita em `public-api.test.ts` e Content-Type vazio/planilha do Windows em `platform-actions.test.ts`).
- **Cobertura dos novos testes:** normalização/legibilidade de cor; geração de token e verificação scrypt; extração de `Bearer`; schemas de unidade/vínculo/chave/importação; parser CSV (BOM, CRLF, delimitadores, aspas, quebras internas, erro de aspas); importação de clientes/produtos (duplicidades no arquivo e no banco com `companyId` da sessão, opt-in, erros por linha, truncamento em 50, limite de 500 linhas, custo/preço/quantidade inválidos, `StockMovement` de saldo inicial, falha de gravação isolada); guardas `requireManager` em todas as escritas; isolamento por `companyId` e auditoria em unidades/chaves/importação; token exibido uma única vez e nunca auditado; limite de 20 chaves; revogação; rota pública (401 sem banco, busca por prefixo sem token em claro, hash divergente, inativa/revogada, 429 com `Retry-After`, 404, 403 por recurso, 400 de `limit`, `companyId` da URL ignorado, `no-store`, `limit` padrão, 500 sem vazamento, `lastUsedAt`); serviço por recurso incluindo `summary`; contrato SQL das duas migrations.
- **Suíte existente:** sem regressões.

## 9. Validações de build e estáticas (local)

| Verificação | Resultado |
|---|---|
| `npm test` | Passou — 63 arquivos, 900 testes |
| `npm run typecheck` | Passou (0 erros) |
| `npm run lint` | Passou (0 erros) |
| `npx prisma validate` | Schema válido |
| `npx prisma generate` | Client gerado |
| `npm run build` | Passou (rotas `/configuracoes/unidades`, `/configuracoes/api`, `/configuracoes/importar` e `/api/public/v1/[resource]` geradas) |
| `npm audit --audit-level=high` | 0 vulnerabilidades |

## 10. Preview Vercel

- Deploy de Preview (escopo `menu-flow1`, projeto `manageone`, **sem `--prod`**):
  `https://manageone-b9zeyg9wi-menu-flow1.vercel.app` (deployment
  `dpl_ADwqYKLKufiAjNcCgjJkGhqMJAu8`, target `preview`, status **Ready**).
- A URL está sob Deployment Protection da Vercel (redireciona para login sem
  sessão autorizada), portanto a validação visual autenticada das novas telas
  no Preview depende de login no navegador do proprietário.
- Production **não** foi alterada.

## 11. Migrations e dados

- Duas migrations novas, aditivas, testadas em PostgreSQL 18.7 isolado (seção 6).
- Nenhuma migration, alteração de dados, credencial ou variável em Production.
- Neon sandbox via workflow continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com 8 empresas reais — exit 3); a validação real usou o PostgreSQL local em WSL.
- `scripts/unlock-account.ts` permanece fora dos commits.

## 12. GitHub Actions (PR)

- **PR:** [#54](https://github.com/techflowindustries/ManageOne/pull/54), aberto para `main` sem merge (dependente dos PRs #50, #51, #52 e #53, ainda abertos).
- **Commit de código:** `bb6ceac` (correção do alerta CodeQL incluída).
- **`validate`:** passou no GitHub Actions (run `50090142044`, PostgreSQL descartável + testes + build).
- **CodeQL:** passou no commit `bb6ceac` (run `154434150468`; `Analyze (actions)` e `Analyze (javascript-typescript)` verdes, run `50090123939`), sem supressão de alertas. O alerta alto emitido no commit anterior (`18b62eb`, hash SHA-256 no fluxo da chave de API) foi corrigido com scrypt + prefixo e o GitHub confirmou 0 alertas abertos no branch.
- **Mergeability:** PR `MERGEABLE`, estado `CLEAN` no commit de código; sem merge automático. `main` não foi alterada.

## 13. Riscos residuais e pendências

- A validação autenticada das novas telas e da API pública no Preview depende de login/autorização do proprietário; o rate limit e a autenticação por chave foram validados por testes automatizados locais, não por chamadas reais contra o Preview.
- `keyPrefix` tem 7 caracteres aleatórios além de `moc_live_` (42 bits); colisões entre chaves são improváveis e tratadas (a verificação percorre até 10 candidatos do mesmo prefixo), mas um volume muito alto de chaves poderia gerar mais de 10 candidatos no mesmo prefixo — hoje limitado a 20 chaves ativas por empresa.
- A verificação scrypt por requisição tem custo de CPU; o rate limit de 120 req/min por chave e o limite de chaves ativas mitigam abuso, mas integrações de alto volume devem ser observadas.
- A importação CSV é síncrona e processa linha a linha (até 500 linhas); arquivos maiores devem ser divididos, como orientado na tela.
- Integração real contra Neon em branch isolada segue bloqueada pelo portão de banco (dados reais); requer banco de teste dedicado.
- Não há integração externa nova nesta etapa; nenhuma credencial adicional é necessária.

## 14. Recomendações

- Revisar o PR e só promover após autorização explícita, com as Etapas 4–7 integradas antes ou junto.
- Aplicar as duas migrations somente no ambiente autorizado, com `prisma migrate deploy` (nunca `migrate reset`/`db push`).
- No Preview autenticado, validar: criar/ativar/desativar/definir padrão/remover unidade e vincular membro; salvar cor da marca e conferir o avatar/shell; criar chave, copiar o token uma única vez e revogar; chamar `GET /api/public/v1/customers` com e sem escopo, `limit` inválido e chave revogada; importar modelos de clientes e produtos e conferir o resumo e o saldo inicial em estoque.
- Se integrações de alto volume forem necessárias, avaliar paginação por cursor na API pública v1.1 e revisão do custo de scrypt por requisição.

## 15. Estado da branch e critérios de conclusão

- Branch `feature/manage-one-multiunit-api-ux` com commits próprios (`18b62eb`, `bb6ceac`); PR #54 aberto para revisão **sem merge**. `main` não foi alterada e `scripts/unlock-account.ts` permanece fora dos commits.
- Critérios atendidos: auditoria documentada; B1–B10 resolvidos no código local; unidades, personalização, API pública v1, importação CSV e estados de UX implementados e testados; permissões e isolamento multiempresa cobertos por testes e pelo banco isolado; migrations aditivas validadas em PostgreSQL; 900 testes, typecheck, lint, prisma, build e audit aprovados; alerta CodeQL corrigido sem supressão; documentação atualizada; Preview gerado; nenhuma operação em Production.
