# Etapa 5 — Auditoria inicial (Gestão empresarial)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-business-management` (criada a partir de `feature/manage-one-production-reliability` — `78d26f7`, Etapa 4; não de `main`)
- **Escopo:** módulos existentes (Agenda, Orçamentos, Clientes, Estoque, Ordens de Serviço, Relatórios, IA, Equipe), schema Prisma, permissões, navegação, dashboard, relatórios e padrões de auditoria/validação.
- **Regra desta etapa:** nenhuma alteração em Production, nenhum commit na `main`, sem credenciais/segredos, sem migrations destrutivas, sem serviços pagos, sem dados fictícios ou botões vazios. Este documento consolida a auditoria feita **antes** de qualquer alteração de código.

## 1. O que já estava correto e foi reutilizado

- **Autenticação e sessão:** `requireActiveSubscription`, `requireModule`, `requireManager`, `getSession`, `canAccessModule`, `isManager`, `canManageMember`. `companyId` e `userId` vêm sempre da sessão.
- **Módulos operacionais:** Agenda/Serviços, Orçamentos, Clientes, Estoque (produtos, categorias e movimentações com saldo), Ordens de Serviço, Lembretes, Relatórios com exportação CSV e IA. **Vendas/orçamentos, estoque e serviços/agenda já existiam** e não foram recriados.
- **Multi-tenant no banco:** migrations anteriores já usavam FKs compostas `(companyId, id)` e FKs de membership `(companyId, userId)` para impedir vínculo cruzado; padrão seguido nesta etapa.
- **Auditoria:** `audit()` grava `AuditLog` append-only com `companyId`/`actorUserId` da sessão.
- **Padrões de action:** `ActionState`, `toFieldErrors`, Zod, `parseMoneyCents`, `zonedDateTimeToUtc` (America/Sao_Paulo), `updateMany` condicional para transições, `revalidatePath`.
- **UI:** `Card`, `CardHeader`, `Table`, `Badge`, `StatTile`, `PageHeader`, `EmptyState`, `Pagination`, `Button`, `ButtonLink`, `Field`/`Input`/`Select`/`Textarea`.
- **Navegação e SEO:** `navigation.ts` com `module` por item e `pageTitles`; `robots.ts` com rotas privadas bloqueadas; `app-shell.tsx` com ícones Lucide.
- **Equipe:** lista de módulos em `src/app/(app)/equipe/modules.ts` e leitura em `actions.ts`/`validation/operations.ts` com 7 chaves (`AGENDA`, `ORCAMENTOS`, `CLIENTES`, `ESTOQUE`, `ORDENS`, `RELATORIOS`, `IA`).

## 2. Lacunas encontradas e classificação

| # | Severidade | Achado | Impacto | Remediação prevista |
|---|---|---|---|---|
| G1 | Alta (escopo) | Sem módulo financeiro: não há contas a receber/pagar, categorias, centros de custo, contas bancárias, baixa nem cancelamento. | Gestão empresarial incompleta; indicadores financeiros ausentes. | Financeiro com lançamentos, cadastros auxiliares, baixa/cancelamento condicionais e leitura por módulo. |
| G2 | Alta (escopo) | Sem CRM: nenhum pipeline de oportunidades, estágio, previsão de fechamento ou tags de clientes. | Sem visão comercial nem segmentação. | Oportunidades com estágios, `closedAt`, responsável membro da empresa e tags validadas por empresa. |
| G3 | Alta (escopo) | Estoque registra movimentações manuais, mas não há compras: fornecedores, pedidos, itens ou entrada automática de estoque no recebimento. | Reposição sem rastreabilidade de pedido/fornecedor. | Compras com fornecedores, pedidos numerados, transições de status e recebimento transacional que gera `StockMovement` de ENTRADA. |
| G4 | Alta (escopo) | Sem RH: não há departamentos, cargos nem dados de colaboradores (admissão, contrato, salário). | Dados trabalhistas fora do sistema. | RH restrito a gestores com departamentos, cargos e `EmployeeProfile` por membro da empresa. |
| G5 | Alta (escopo) | Sem repositório de documentos da empresa: nenhum upload, listagem, validade ou download controlado. | Contratos, notas e arquivos de RH fora do sistema ou em links públicos. | Documentos com conteúdo em banco, limite de 10 MB, tipos/extensões permitidos, nome saneado e download autenticado por empresa. |
| G6 | Média (permissões) | `ModuleKey` tem 7 valores; não há como liberar Financeiro, CRM, Compras ou Documentos por perfil na Equipe. | Novos módulos não seriam controláveis por módulo. | Novos valores no enum (`FINANCEIRO`, `CRM`, `COMPRAS`, `DOCUMENTOS`) e inclusão nas telas/schemas da Equipe. |
| G7 | Média (observabilidade) | Dashboard e relatórios só mostram operação (agenda, orçamentos, ordens); sem indicadores financeiros nem de CRM. | Gestão cega a recebíveis, pagáveis, vencidos e oportunidades. | Agregados opcionais em `getDashboardData`/`getOperationalReport`, incluídos apenas quando o módulo está liberado. |
| G8 | Média (integridade) | Não existem tabelas/constraints para os novos domínios. | Risco de vínculo cruzado entre empresas em referências de categoria, centro de custo, conta, cliente, fornecedor, produto, departamento, cargo e colaborador. | 14 tabelas novas com FKs compostas `(companyId, id)` e FKs de membership `(companyId, userId)`; migration aditiva. |
| G9 | Média (corridas) | Sem regras para baixa/cancelamento de lançamento, mudança de estágio e recebimento de pedido em concorrência. | Dupla baixa, estágio sobrescrito ou estoque somado duas vezes. | `updateMany` condicional por status/estágio atual; recebimento reivindicado dentro de transação e atualização atômica de saldo. |
| G10 | Média (arquivos) | Sem regras de upload: `next.config.ts` usa o limite padrão de Server Actions; sem validação de MIME/extensão/nome. | Upload de tipos indevidos, nomes com caminho e payload acima do esperado. | Helpers puros em `src/lib/document-files.ts`, limite de 10 MB na action, `serverActions.bodySizeLimit: "12mb"` e download sempre como anexo. |
| G11 | Baixa (navegação) | Rotas novas não existem em navegação, títulos, `robots.ts` nem nos ícones do shell. | Módulos inacessíveis ou indexáveis. | Grupo "Gestão", RH em "Rotina", `pageTitles`, bloqueio no `robots.ts` e ícones. |
| G12 | Baixa (testes) | Nenhum teste para os novos módulos nem para o contrato SQL da nova migration. | Regressões de isolamento/permissão passariam despercebidas. | `tests/business-management.test.ts` (33 testes) e caso novo em `tests/tenant-integrity-migrations.test.ts`. |

## 3. Decisões de permissão

- **Financeiro, CRM, Compras, Documentos:** acesso pelo `requireModule` correspondente. Leitura liberada pelo módulo; mutações de Financeiro, Compras e Documentos restritas a `isManager` (proprietário/administrador). CRM permite mutações a quem tem o módulo liberado, rejeitando referências fora da empresa.
- **RH:** não possui `ModuleKey`; toda a página e actions usam `requireManager` (o salário é dado sensível).
- **Documentos:** download em `/api/documents/[id]` exige sessão, assinatura ativa, módulo `DOCUMENTOS` e filtro por `companyId` da sessão.

## 4. Ambientes e limites desta validação

- **Local/CI:** testes unitários com mocks e PostgreSQL 18.7 isolado em WSL (`manageone_staging`).
- **Neon sandbox via workflow:** continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com empresas reais — exit 3).
- **Preview Vercel:** somente sem `--prod`; validação autenticada depende de login do proprietário (Deployment Protection).
- **Production:** nenhuma operação executada, nenhuma migration aplicada, nenhuma variável/credencial alterada.
