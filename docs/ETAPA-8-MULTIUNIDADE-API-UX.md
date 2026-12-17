# Etapa 8 — Multiunidades, personalização, API pública, import/export e UX

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-multiunit-api-ux` (a partir de `feature/manage-one-intelligence-bi`, Etapa 7; não de `main`)
- **Dependência:** Etapas 4 (PR #50), 5 (PR #51), 6 (PR #52) e 7 (PR #53) abertas, sem merge; esta etapa não altera a `main`.
- **Auditoria inicial:** [`docs/etapa-8-auditoria-inicial.md`](./etapa-8-auditoria-inicial.md)
- **Relatório final:** [`docs/etapa-8-relatorio-final.md`](./etapa-8-relatorio-final.md)

## 1. Escopo entregue

| Área | Entregue |
|---|---|
| Unidades/filiais | Modelo `Unit` (`companyId`, `name`, `code` 2–20 em maiúsculo `[A-Z0-9-]+`, `phone`, `address`, `city`, `state`, `active`, `isDefault`) com `@@unique([companyId, code])`, `@@unique([companyId, id])`, `@@index([companyId, active])` e índice parcial único `Unit_companyId_default_key` (`WHERE "isDefault" = true`), garantindo no máximo uma unidade padrão por empresa. |
| Vínculo de membros | `Membership.unitId` opcional via FK composta `(companyId, unitId) -> Unit(companyId, id)` (`NoAction`), impedindo vínculo com unidade de outra empresa. |
| Tela de unidades | `/configuracoes/unidades`: leitura para membros ativos; criar (nome, código, contato, endereço, cidade, UF, ativa, padrão), ativar/desativar, definir padrão, remover (desvincula membros da empresa em transação) e vincular membros às unidades — escritas via `requireManager`. |
| Personalização | `CompanySettings.brandColor` (hex `#RRGGBB`, vazio remove), campo em `/configuracoes`, aplicado no avatar da empresa do `AppShell` com cor de texto legível calculada por luminância (`readableTextOn`); nome da unidade do membro aparece no subtítulo do shell. |
| API pública v1 | Modelo `ApiKey` (hash lento scrypt `keyHash @unique`, `keyPrefix` indexado = primeiros 24 caracteres de `moc_live_…` para chaves novas, com busca retrocompatível pelo prefixo legado de 16, `scopes ApiScope[]`, `active`, `lastUsedAt`, `revokedAt`, `createdById`) com FK composta de membership `(companyId, createdById)`; enum `ApiScope` (`CUSTOMERS_READ`, `APPOINTMENTS_READ`, `QUOTES_READ`, `ORDERS_READ`, `PRODUCTS_READ`, `REPORTS_READ`). |
| Tela de chaves | `/configuracoes/api` (página e actions com `requireManager`): cria chave com nome e escopos (máximo 20 ativas por empresa), exibe o token uma única vez com aviso e botão de copiar (fallback manual se a área de transferência falhar), lista prefixo/escopos/status/último uso/criador e revoga com confirmação. |
| Rota pública | `GET /api/public/v1/[resource]` (`customers`, `appointments`, `quotes`, `orders`, `products`, `summary`), `Authorization: Bearer`, somente leitura. |
| Importação CSV | `/configuracoes/importar` (página e action com `requireManager`): upload `.csv` de clientes ou produtos, limite de 512 KB e 500 linhas, modelos para baixar, parser próprio com `;`/`,`, BOM, aspas duplas e quebras internas, relatório de erros por linha (até 50 + truncamento), duplicidades ignoradas, entrada de estoque para saldo inicial, link para exportação existente em `/relatorios`. |
| Auditoria | Eventos `unit.created`, `unit.updated`, `unit.deleted`, `unit.member_assigned`, `api_key.created`, `api_key.revoked`, `data.imported`, sem token, hash, senha ou dados pessoais. |

## 2. API pública v1

- **Autenticação:** `Authorization: Bearer <token>`; os candidatos são localizados pelo prefixo (`ApiKey.keyPrefix`, indexado) consultando o prefixo novo de 24 caracteres e o legado de 16 (`{ in: [...] }`), e o token é conferido com scrypt + comparação em tempo constante (`verifyPassword`), nunca comparado em claro; sem candidato, executa `burnPasswordCheck` para equalizar o custo. Token ausente/malformado, chave inexistente, inativa ou revogada recebem `401 { "error": "unauthorized" }` sem distinguir o motivo.
- **Escopos:** cada recurso exige um escopo; sem o escopo, `403 { "error": "insufficient_scope", "requiredScope": "..." }`.

| Recurso | Escopo | Conteúdo |
|---|---|---|
| `customers` | `CUSTOMERS_READ` | id, nome, telefone, e-mail, opt-in, criado/atualizado |
| `appointments` | `APPOINTMENTS_READ` | id, título, início, fim, status, valor, cliente, serviço |
| `quotes` | `QUOTES_READ` | id, número, status, total, validade, criado em, cliente |
| `orders` | `ORDERS_READ` | id, número, descrição, status, prioridade, valor, abertura, prazo, cliente |
| `products` | `PRODUCTS_READ` | id, nome, código, quantidade, estoque mínimo, preço, ativo, atualizado em |
| `summary` | `REPORTS_READ` | relatório operacional do mês (`getOperationalReport`) + alertas (`analyzeCompany`) |

- **Parâmetros e limites:** `limit` padrão 50, aceito apenas como inteiro de 1 a 100 (`400 { "error": "invalid_limit", "maxLimit": 100 }`); recurso desconhecido `404 { "error": "not_found" }`; `companyId` da URL é ignorado — a empresa vem sempre da chave; rate limit de 120 requisições/minuto por chave via `consumeRateLimit("public-api:<keyId>", 120, 60)` (`429 { "error": "rate_limited" }` com `Retry-After: 60`).
- **Respostas:** sucesso `200 { data, meta: { resource, limit } }`; falha inesperada `500 { "error": "internal_error" }` sem detalhes internos; todas as respostas com `Cache-Control: no-store`.
- **Uso da chave:** `lastUsedAt` atualizado com `where: { id, companyId, active: true }`.

## 3. Importação CSV

- **Tipos e colunas:**
  - `clientes`: `Nome` (obrigatória), `Telefone`, `E-mail`, `Opt-in` (`Sim/Não`, `S/N`, `1/0`, `true/false`; vazio = não). Duplicidade detectada por e-mail ou telefone (no arquivo e no banco, sempre com `companyId` da sessão) é ignorada e contabilizada em `skipped`.
  - `produtos`: `Nome` (obrigatória), `Código`, `Descrição`, `Estoque mínimo`, `Custo`, `Preço`, `Fornecedor`, `Quantidade inicial` (inteiro 0–1.000.000). Código repetido no arquivo ou na empresa é ignorado; custo/preço usam `parseMoneyCents` (vazio = 0, texto inválido = erro). Quantidade inicial > 0 cria `StockMovement` `ENTRADA` com motivo `"Saldo inicial importado via CSV"` na mesma transação do produto.
- **Cabeçalho:** aceita acentos, maiúsculas e espaços (normalização); coluna desconhecida, repetida ou ausência de `Nome` interrompe o arquivo com mensagem clara.
- **Erros por linha:** validados com `customerSchema`/`productSchema`; máximo de 50 detalhes exibidos, com aviso de omissão; linhas válidas continuam sendo importadas. Se nada for importado e houver erros, nada é auditado como importação.
- **Action:** exige `requireManager`, valida tipo, presença do arquivo, extensão `.csv`, `Content-Type` permitido (`text/csv`, `application/csv`, `text/plain`, `application/vnd.ms-excel`, `application/octet-stream` ou vazio; parâmetros como `; charset=utf-8` são ignorados) e tamanho (512 KB), usa `companyId`/`userId` da sessão, audita `data.imported` sem dados pessoais e revalida as rotas de configurações, clientes/estoque e painel.

## 4. Permissões e segurança

- `companyId` e `userId` vêm sempre da sessão (`requireManager` / `requireActiveSubscription`); nenhum identificador de empresa é aceito de formulário ou query string na API pública.
- `/configuracoes/unidades`: leitura com `requireActiveSubscription`; todas as escritas com `requireManager`.
- `/configuracoes/api` e `/configuracoes/importar`: página e actions com `requireManager`.
- Toda atualização/remoção usa `where: { id, companyId }` ou `updateMany`/`deleteMany` com `companyId`; operações compostas rodam em transação.
- Tokens de API: 24 bytes aleatórios em base64url após `moc_live_`; apenas o hash lento scrypt (formato `scrypt$N$r$p$salt$hash` do helper de senhas) e o prefixo são persistidos (24 caracteres para chaves novas; chaves antigas com prefixo de 16 continuam localizáveis e válidas sem migração); o token completo só existe na resposta da criação e nunca é auditado ou logado.
- Importação CSV: além da extensão `.csv` e dos limites de tamanho/linhas, a action recusa `Content-Type` claramente alheio (ex.: `text/html`, `application/pdf`) como defesa em profundidade; o conteúdo continua sendo interpretado apenas como texto e validado linha a linha.
- `robots.ts` bloqueia `/configuracoes` e `/api`.
- Nenhuma migration, variável, credencial ou dado foi alterado em Production; nenhuma operação externa foi executada.

## 5. Arquivos criados

- `prisma/migrations/20261217230000_multiunit_api_ux/migration.sql`
- `prisma/migrations/20261217233000_api_key_prefix_index/migration.sql`
- `src/lib/{color.ts,csv.ts}` (extensão), `src/lib/security/api-keys.ts`, `src/lib/validation/platform.ts`
- `src/lib/services/{public-api.ts,import.ts}`
- `src/app/api/public/v1/[resource]/route.ts`
- `src/app/(app)/configuracoes/unidades/{page.tsx,actions.ts,unit-forms.tsx}`
- `src/app/(app)/configuracoes/api/{page.tsx,actions.ts,api-key-forms.tsx}`
- `src/app/(app)/configuracoes/importar/{page.tsx,actions.ts,import-form.tsx}`
- `tests/{platform-core.test.ts,import-service.test.ts,platform-actions.test.ts,public-api.test.ts}`
- `docs/etapa-8-auditoria-inicial.md`, `docs/ETAPA-8-MULTIUNIDADE-API-UX.md`, `docs/etapa-8-relatorio-final.md`

## 6. Arquivos modificados

- `prisma/schema.prisma` (enum `ApiScope`, modelos `Unit` e `ApiKey`, `CompanySettings.brandColor`, `Membership.unitId` e relações inversas)
- `src/lib/{action-state.ts,csv.ts,labels.ts}`, `src/lib/validation/operations.ts`
- `src/app/(app)/configuracoes/{page.tsx,actions.ts,company-form.tsx}`
- `src/app/(app)/layout.tsx`, `src/components/app-shell.tsx`, `src/app/robots.ts`
- `tests/{csv.test.ts,tenant-integrity-migrations.test.ts}`

## 7. Migration e integridade

- Migration aditiva `20261217230000_multiunit_api_ux`: enum `ApiScope`, colunas `CompanySettings.brandColor` e `Membership.unitId`, tabelas `Unit` e `ApiKey`, índices (incluindo o parcial único `Unit_companyId_default_key`), FKs `Membership_companyId_unitId_tenant_fkey` e `ApiKey_companyId_createdById_membership_fkey`, FKs de empresa com `Cascade`; sem `DROP`, `TRUNCATE`, reset ou alteração de dados existentes.
- Aplicada com `prisma migrate deploy` em **PostgreSQL 18.7 isolado** (`manageone_staging` em WSL) e verificada com dados de teste próprios (removidos ao final):
  - tabelas, enum, colunas e índices presentes, com o predicado parcial `WHERE ("isDefault" = true)`;
  - caminhos válidos aceitos (código repetido em outra empresa, vínculo de membro à unidade da própria empresa e chave criada por membro da empresa);
  - 6 bloqueios confirmados: membro vinculado a unidade de outra empresa, chave com criador sem vínculo na empresa, segunda unidade padrão na mesma empresa, código repetido na mesma empresa, hash de chave repetido e unidade com empresa inexistente;
  - várias unidades não padrão aceitas; remoção da empresa zerou unidades e chaves (`units_restantes=0`, `keys_restantes=0`).
- Migration incremental `20261217233000_api_key_prefix_index` adiciona o índice `ApiKey_keyPrefix_idx` para a busca por prefixo (também aplicada e verificada no PostgreSQL isolado, sem comandos destrutivos).
- Contrato SQL coberto em `tests/tenant-integrity-migrations.test.ts` (testes da Etapa 8).
- Nenhum dado real foi tocado; nenhuma migration foi aplicada em Production ou no Neon sandbox.

## 8. Ambientes não validados

- **Preview Vercel:** somente sem `--prod`; a validação autenticada depende de login do proprietário (Deployment Protection).
- **Neon sandbox:** bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com empresas reais — exit 3).
- **Production:** não acessada.
