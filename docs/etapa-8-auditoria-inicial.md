# Etapa 8 — Auditoria inicial (multiunidades, personalização, API pública, import/export e UX)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-multiunit-api-ux` (criada a partir de `feature/manage-one-intelligence-bi`, Etapa 7; não de `main`)
- **Escopo:** estrutura organizacional (unidades), personalização da empresa, API pública versionada com chaves, importação/exportação CSV, estados de interface (carregamento, erro, vazio), permissões, auditoria e integridade multiempresa.
- **Regra desta etapa:** nenhuma alteração em Production, nenhum commit na `main`, sem credenciais/segredos reais, sem migrations destrutivas, sem dados fictícios ou botões vazios. Este documento consolida a auditoria feita **antes** de qualquer alteração de código.

## 1. O que já existia e foi reutilizado

- **Empresa e preferências:** `Company` (nome, segmento, telefone, fuso, moeda) e `CompanySettings` (estoque negativo, limite mensal de IA, aviso de lembrete, alerta de estoque baixo, onboarding, horário de funcionamento). Tela `/configuracoes` com `CompanySettingsForm` e `updateCompanySettingsAction` (`requireManager`), validação `companySettingsSchema` em `src/lib/validation/operations.ts`, transação e auditoria `company.settings_updated`.
- **Associações/equipe:** `Membership` com `role`, `moduleAccess`, `active`, `jobTitle` e chaves únicas `(userId, companyId)` / `(companyId, userId=`. Tela `/equipe` restrita a gestor nas escritas.
- **Permissões:** `requireActiveSubscription`, `requireModule`, `requireManager`, `canManage`, `canAccessModule`, `isManager` em `src/lib/auth/*` e `src/lib/permissions.ts`; `companyId`/`userId` sempre da sessão.
- **Proteção de tokens:** `generateToken`/`hashToken` (SHA-256) em `src/lib/auth/tokens.ts` e rate limit atômico `consumeRateLimit` em `src/lib/security/rate-limit.ts`.
- **Exportação CSV:** `GET /relatorios/exportar?tipo=...&periodo=...` (`src/app/(app)/relatorios/exportar/route.ts`), `buildCsv` em `src/lib/services/reports.ts` (limite de linhas, recorte de truncamento) e helpers em `src/lib/csv.ts` (`csvCell` com neutralização de fórmulas, `csvMoney`, `csvDateTime`, `csvLine`, `STATUS_LABEL`). Exportação de clientes já restrita a gestor e auditada (`report.exported`).
- **Estados de UX:** `src/app/(app)/loading.tsx` (skeleton com `aria-busy`/`aria-live`), `src/app/error.tsx` (mensagem neutra + tentar novamente), `src/app/global-error.tsx`, `src/app/not-found.tsx`, componentes `EmptyState`, `ActionFeedback`, `Field/Input/Select/Textarea`, botões com estado pendente e tabelas com rolagem horizontal.
- **Navegação e SEO:** `src/lib/navigation.ts` com títulos, `robots.ts` já bloqueando `/configuracoes` e demais áreas autenticadas.
- **Auditoria e notificações:** `audit()` append-only sem segredos.
- **Padrão multiempresa no banco:** `@@unique([companyId, id])`, FKs compostas `(companyId, ...)` e FKs de membership `(companyId, userId)` já consolidados nas Etapas 5–7.

## 2. Lacunas encontradas e classificação

| # | Severidade | Achado | Impacto | Remediação prevista |
|---|---|---|---|---|
| B1 | Alta (escopo) | Não existe modelo, tela nem vínculo de unidade/filial; `Company` é a única hierarquia organizacional. | Empresas com mais de um endereço/equipe não conseguem organizar a operação. | Modelo `Unit` (nome, código, contato, endereço, cidade, UF, ativa, padrão) com `@@unique([companyId, code])` e vínculo opcional `Membership.unitId` por FK composta; página `/configuracoes/unidades` para criar, ativar/desativar, definir padrão, remover e vincular membros; no máximo uma unidade padrão por empresa (índice parcial único). |
| B2 | Média (personalização) | A empresa não tem identidade visual própria no painel. | Dificulta reconhecimento da marca por equipes multiempresa. | Campo `CompanySettings.brandColor` (hex `#RRGGBB` validado) editável em `/configuracoes`, aplicado no avatar da empresa no shell com cor de texto legível calculada por luminância. |
| B3 | Alta (escopo) | Não existe API pública nem gerenciamento de chaves de acesso. | Integrações externas não têm caminho autenticado e isolado. | Modelo `ApiKey` (hash lento scrypt, prefixo indexado, escopos, ativo, revogado em, último uso, criador) com FK de membership; escopos `CUSTOMERS_READ`, `APPOINTMENTS_READ`, `QUOTES_READ`, `ORDERS_READ`, `PRODUCTS_READ`, `REPORTS_READ`; chave exibida uma única vez na criação; página `/configuracoes/api` para criar/revogar; rota `GET /api/public/v1/[resource]` somente leitura. |
| B4 | Alta (segurança API) | Sem autenticação por hash, escopo, rate limit e auditoria, uma API pública poderia vazar dados entre empresas. | Exposição de dados ou abuso de requisições. | Autenticação `Authorization: Bearer` com hash (comparação no banco por hash, nunca token em claro), recusa de chave inativa/revogada (401 genérico), escopo obrigatório (403), recurso desconhecido (404), rate limit por chave (`consumeRateLimit`), todas as consultas com `companyId` da chave, `Cache-Control: no-store`, auditoria `api_key.created`/`api_key.revoked`. |
| B5 | Alta (escopo) | Existe exportação CSV, mas não existe importação. | Carga inicial de clientes/produtos feita manualmente. | Parser CSV próprio em `src/lib/csv.ts` (`parseCsv` com aspas, aspas duplas, BOM, CRLF e detecção de `;`/`,`), serviço `src/lib/services/import.ts` com limite de 500 linhas e 512 KB, validação por linha (reaproveitando `customerSchema`/`productSchema` e `parseMoneyCents`), relatório de erros por linha, duplicidade de cliente por e-mail/telefone, movimentação de entrada para saldo inicial de produto, página `/configuracoes/importar` restrita a gestor e auditoria `data.imported` sem dados pessoais. |
| B6 | Média (integridade) | Novas tabelas sem chaves compostas/FKs cruzadas permitiriam unidade/membro ou chave com criador de outra empresa. | Vazamento entre empresas. | `@@unique([companyId, id])` em `Unit` e `ApiKey`; FK `Membership(companyId, unitId) -> Unit(companyId, id)`; FK `ApiKey(companyId, createdById) -> Membership(companyId, userId)`; FK para `Company` com `Cascade`; migration aditiva sem `DROP`/`TRUNCATE`. |
| B7 | Média (permissões) | Escritas de unidades, chaves e importação precisam de guarda no servidor. | Funcionário poderia criar chaves de API ou importar dados em massa. | Todas as actions exigem `requireManager`; as páginas `/configuracoes/api` e `/configuracoes/importar` exigem `requireManager`; `/configuracoes/unidades` permite leitura para membros e escritas apenas para gestor; remoção/atualização sempre com `where: { id, companyId }` (ou `updateMany`/`deleteMany` com `companyId`). |
| B8 | Média (auditoria) | Eventos de unidade, chave de API e importação sem trilha. | Difícil rastrear quem criou/revogou chave ou importou dados. | Eventos `unit.created`, `unit.updated`, `unit.deleted`, `unit.member_assigned`, `api_key.created`, `api_key.revoked`, `data.imported` via `audit()`, sem token, hash, senha ou dados pessoais em metadados. |
| B9 | Baixa (UX) | Novas páginas precisam manter o padrão visual e de acessibilidade. | Inconsistência de feedback e estados vazios. | Reutilizar `PageHeader`, `Card`, `Badge`, `EmptyState`, `Table`, `ActionFeedback`, `Field/Input/Select/Textarea`; estados pendentes nos formulários; confirmação antes de revogar chave/remover unidade; segredo da chave exibido uma única vez com aviso e botão de copiar; links de acesso na tela de Configurações; estados globais de loading/erro/404 existentes mantidos. |
| B10 | Baixa (testes) | Sem testes de parser CSV, importação, unidades, chaves, API pública e contrato SQL da Etapa 8. | Regressões de isolamento/validação passariam despercebidas. | Testes puros (parser, cor), serviço de importação, actions multiempresa/permissões, rota pública (401/403/404/429/200 e isolamento por `companyId`) e contrato SQL da migration; validação da migration em PostgreSQL isolado. |

## 3. Decisões de permissão e escopo

- **`/configuracoes/unidades`:** visível para membros ativos; criar/editar status/definir padrão/remover/vincular membro exigem `isManager` no servidor.
- **`/configuracoes/api`:** página e actions exigem `requireManager` (chaves são credenciais da empresa).
- **`/configuracoes/importar`:** página e action exigem `requireManager`; limite de 500 linhas e 512 KB por arquivo.
- **API pública v1:** somente leitura (`GET`), escopos explícitos por recurso; chave sem escopo necessário recebe 403; chave inválida/revogada/inativa 401 sem distinguir o motivo; rate limit de 120 requisições/minuto por chave; resposta `no-store`.
- **Personalização:** `brandColor` restrito a hexadecimal de 6 dígitos; entrada vazia remove a personalização e volta ao padrão visual.
- **Exportação:** mantida como está em `/relatorios/exportar`; a nova tela de importação apenas orienta e linka a exportação existente, sem duplicar rota.

## 4. Ambientes e limites desta validação

- **Local/CI:** testes com mocks estritos; PostgreSQL 18.7 isolado em WSL (`manageone_staging`) para aplicar a migration e confirmar constraints/índice parcial.
- **Neon sandbox via workflow:** continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com empresas reais — exit 3).
- **Preview Vercel:** somente sem `--prod`; validação autenticada depende de login do proprietário (Deployment Protection).
- **Production:** nenhuma operação executada, nenhuma migration aplicada, nenhuma variável/credencial alterada.
- **Ambiente externo:** nenhuma integração externa nova é necessária; a API pública é servida pelo próprio app e autenticada por chaves geradas pela empresa.
