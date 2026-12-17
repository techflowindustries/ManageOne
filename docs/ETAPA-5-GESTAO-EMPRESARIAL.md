# Etapa 5 — Gestão empresarial (documentação técnica)

Documentação técnica dos módulos Financeiro, CRM, Compras, RH e Documentos, da
migration `20261217150000_business_management` e da integração com dashboard e
relatórios. Este documento **não** contém segredos.

## 1. Visão geral

| Módulo | Rota | `ModuleKey` | Leitura | Mutações | Auditoria |
|---|---|---|---|---|---|
| Financeiro | `/financeiro` | `FINANCEIRO` | Módulo liberado | `isManager` | Sim |
| CRM | `/crm` | `CRM` | Módulo liberado | Módulo liberado | Sim |
| Compras | `/compras` | `COMPRAS` | Módulo liberado | `isManager` | Sim |
| RH | `/rh` | — (sem módulo) | `requireManager` | `requireManager` | Sim |
| Documentos | `/documentos` | `DOCUMENTOS` | Módulo liberado | `isManager` | Sim |
| Download de documento | `/api/documents/[id]` | `DOCUMENTOS` | Sessão + assinatura ativa + módulo | — | — |

Reaproveitados sem recriação: Vendas/Orçamentos, Estoque (produtos e saldo),
Serviços/Agenda, Clientes, Ordens de Serviço, Lembretes e exportação CSV de
relatórios.

Novos `ModuleKey` (`FINANCEIRO`, `CRM`, `COMPRAS`, `DOCUMENTOS`) foram incluídos
na Equipe (`src/app/(app)/equipe/modules.ts`, `actions.ts`, `validation/operations.ts`).
RH permanece fora da lista de módulos por expor salário e dados trabalhistas.

## 2. Modelo de dados e migration

Migration aditiva `prisma/migrations/20261217150000_business_management/migration.sql`
(524 linhas), sem `DROP`, `TRUNCATE` ou alteração de dados existentes.

**Tabelas novas (14):** `FinancialCategory`, `CostCenter`, `BankAccount`,
`FinancialEntry`, `Supplier`, `PurchaseOrder`, `PurchaseOrderItem`,
`CrmOpportunity`, `CustomerTag`, `CustomerTagLink`, `Department`, `Position`,
`EmployeeProfile`, `Document`.

**Enum:** `ModuleKey` ganhou `FINANCEIRO`, `CRM`, `COMPRAS`, `DOCUMENTOS`;
novos enums `FinancialEntryKind` (`RECEBER`, `PAGAR`), `FinancialEntryStatus`
(`PENDENTE`, `PAGO`, `CANCELADO`), `BankAccountType` (`CONTA_CORRENTE`,
`POUPANCA`, `CAIXA`, `OUTRO`), `CrmStage` (`NOVO`, `CONTATO_FEITO`, `PROPOSTA`,
`NEGOCIACAO`, `GANHO`, `PERDIDO`), `PurchaseOrderStatus` (`RASCUNHO`, `ENVIADO`,
`RECEBIDO`, `CANCELADO`), `EmployeeContractType` (`CLT`, `PJ`, `AUTONOMO`,
`ESTAGIO`, `OUTRO`) e `DocumentCategory` (`CONTRATO`, `FISCAL`, `RH`, `CLIENTE`,
`OUTRO`).

### Integridade multiempresa

- Todas as entidades têm `companyId` com FK para `Company` (`onDelete: Cascade`).
- Entidades referenciadas por outras tabelas têm índice único composto
  `@@unique([companyId, id])`; as FKs entre entidades usam
  `(companyId, <referência>) → (companyId, id)`:
  - `FinancialEntry` → categoria, centro de custo, conta, cliente, fornecedor;
  - `PurchaseOrder` → fornecedor; `PurchaseOrderItem` → pedido e produto;
  - `CrmOpportunity` → cliente;
  - `CustomerTagLink` → cliente e tag (com `@@unique([companyId, customerId, tagId])`);
  - `Position` → departamento;
  - `EmployeeProfile` → departamento e cargo.
- Autores/responsáveis são vinculados a `Membership(companyId, userId)`:
  `FinancialEntry.createdById`, `PurchaseOrder.createdById`,
  `CrmOpportunity.ownerId`/`createdById`, `EmployeeProfile.userId` e
  `Document.createdById`. Colaborador só recebe perfil de RH se for membro da
  empresa.
- Unicidades por empresa: nome de categoria por tipo, centro de custo, conta,
  fornecedor (validada na action de forma case-insensitive), tag, departamento,
  cargo, `EmployeeProfile(companyId, userId)` e número de pedido
  `PurchaseOrder(companyId, number)`.

## 3. Financeiro

- **Cadastros auxiliares:** categoria (nome + tipo `RECEBER`/`PAGAR`), centro de
  custo e conta bancária (tipo + saldo inicial em centavos). Duplicidades são
  rejeitadas por empresa.
- **Lançamento (`FinancialEntry`):** tipo, descrição, valor (> 0, até
  `2_147_483_647` centavos), vencimento, categoria, centro de custo, conta,
  cliente e fornecedor opcionais. **Toda referência é revalidada dentro de
  `companyId`**; a categoria precisa ter o mesmo tipo do lançamento. A data de
  vencimento é convertida para UTC com fim do dia em America/Sao_Paulo (`23:59`).
- **Baixa e cancelamento:** `updateMany` condicional
  `where: { id, companyId, status: "PENDENTE" }`. Corrida perde a atualização
  (`count !== 1`) e não audita. A baixa grava `PAGO` + `paidAt`.
- **Status:** `PENDENTE → PAGO` (baixa) ou `PENDENTE → CANCELADO`; registros
  baixados/cancelados não são reabertos pela UI.

## 4. CRM

- **Oportunidades (`CrmOpportunity`):** cliente da empresa (obrigatório),
  título, valor em centavos, probabilidade 0–100, previsão de fechamento, origem,
  observações e responsável opcional que precisa ser **membro ativo** da empresa.
- **Estágios:** `NOVO`, `CONTATO_FEITO`, `PROPOSTA`, `NEGOCIACAO`, `GANHO`,
  `PERDIDO`. `closedAt` é definido ao entrar em `GANHO`/`PERDIDO` e limpo ao
  reabrir. A mudança usa `updateMany` condicional pelo `stage` lido
  (`where: { id, companyId, stage: current.stage }`), evitando sobrescrever
  mudança concorrente.
- **Tags:** nome único por empresa e cor `#RRGGBB`. Vínculo cliente–tag só é
  criado se ambos forem da empresa e ainda não existir; remoção filtra
  `companyId`, cliente e tag.

## 5. Compras e recebimento transacional

- **Fornecedores:** nome único por empresa (case-insensitive), documento,
  telefone, e-mail e observações; ativação/desativação condicional por
  `active`.
- **Pedido (`PurchaseOrder` + `PurchaseOrderItem`):** fornecedor ativo da
  empresa, previsão, observações e 1 a 200 itens (`productId` opcional, descrição,
  quantidade inteira 1–1.000.000, custo unitário). Produtos vinculados precisam
  pertencer à empresa; o total é calculado no servidor (soma dos itens, teto
  `2_147_483_647` centavos). Número sequencial por empresa
  (`max(number) + 1`) dentro de transação, com até 3 tentativas em colisão de
  unicidade (`P2002`).
- **Transições de status:** `RASCUNHO → ENVIADO`; `RASCUNHO`/`ENVIADO →
  CANCELADO`. `RECEBIDO` nunca é definido por essa action.
- **Recebimento (`receivePurchaseOrderAction`):** em uma única transação:
  1. reivindica o pedido com `updateMany` condicional
     `where: { id, companyId, status: { in: ["RASCUNHO", "ENVIADO"] } }`,
     gravando `RECEBIDO` + `receivedAt`. Só uma requisição vence;
  2. para cada item com produto e quantidade válida, atualiza o saldo de forma
     atômica com SQL parametrizado (`$queryRawUnsafe` com placeholders):
     `quantity = quantity + $1` filtrado por `id` e `companyId`, com limite
     `-1_000_000..1_000_000`;
  3. cria `StockMovement` do tipo `ENTRADA` com `previousQuantity`,
     `newQuantity`, motivo `Recebimento do pedido de compra #N` e `userId` da
     sessão.
  Qualquer falha na atualização do saldo lança erro e desfaz a transação
  inteira (o pedido não fica `RECEBIDO` sem estoque). Itens avulsos (sem
  produto) são registrados no pedido sem movimentar estoque.

## 6. RH

- Acesso exclusivo de gestores (`requireManager`) na página e em todas as
  actions.
- **Departamentos** e **cargos** (cargo pode referenciar departamento da mesma
  empresa), com nome único por empresa.
- **Perfil do colaborador (`EmployeeProfile`):** chave `(companyId, userId)`,
  `upsert` por membro da empresa. Campos: departamento, cargo, admissão,
  desligamento (não pode ser anterior à admissão), tipo de contrato, salário em
  centavos (até `2_147_483_647`) e observações. O salário **não** é enviado em
  metadados de auditoria.
- **Folha ativa (referência):** soma dos salários de perfis sem data de
  desligamento exibida como indicador, sem geração de folha ou pagamento.

## 7. Documentos

- **Upload (`uploadDocumentAction`):** restrito a gestores, com `DOCUMENTOS`
  liberado. Metadados validados por Zod (título, categoria, descrição,
  validade). Arquivo:
  - obrigatório, não vazio, até **10 MB** (`MAX_DOCUMENT_BYTES`), tamanho
    recalculado no servidor a partir do buffer;
  - MIME permitido **e** extensão compatível (`isAllowedDocumentType`): PDF,
    PNG, JPG/JPEG, WebP, TXT, CSV, DOCX e XLSX;
  - nome saneado por `sanitizeDocumentFileName` (remove diretórios, caracteres
    de controle e `"<>|:*?`, limita a 180 caracteres);
  - conteúdo gravado em `Document.content` (`Bytes`), `createdById` da sessão.
- `next.config.ts`: `experimental.serverActions.bodySizeLimit = "12mb"` para
  suportar o multipart de 10 MB com margem.
- **Listagem:** módulo `DOCUMENTOS`; paginação de 20 itens
  (`lib/pagination.ts`); indicadores de total, armazenamento, vencendo em 30
  dias e vencidos. Sem `content` na consulta de listagem.
- **Exclusão:** gestor, `deleteMany({ id, companyId })`; só audita se removeu 1.
- **Download (`GET /api/documents/[id]`):** rota dinâmica em Node.js.
  Verifica sessão (401), empresa ativa na sessão (403), assinatura vigente
  (403), módulo `DOCUMENTOS` (403) e busca o documento por `{ id, companyId }` da
  sessão (404). Responde com `Content-Disposition: attachment` (fallback ASCII +
  `filename*=UTF-8''`, RFC 5987), MIME permitido ou `application/octet-stream`,
  `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store` e
  `Content-Security-Policy: default-src 'none'; sandbox`.

## 8. Dashboard e relatórios

`getDashboardData(companyId, { includeFinance, includeCrm })` e
`getOperationalReport(companyId, range, { includeFinance, includeCrm })` só
executam as consultas extras quando o módulo está liberado para a sessão
(`canAccessModule`), sempre com `companyId` no `where`:

- **Painel:** a receber pendente, a pagar pendente, contas vencidas (valor e
  quantidade) e oportunidades abertas (quantidade e valor).
- **Relatórios operacionais:** recebido no período (baixas `RECEBER`/`PAGO` por
  `paidAt`), pago no período (`PAGAR`/`PAGO`) e oportunidades ganhas no período
  (`GANHO` com `closedAt` dentro do intervalo).

Quando o módulo não está liberado, os campos retornam `null` e nenhuma seção é
renderizada.

## 9. Navegação e integração na aplicação

- `src/lib/navigation.ts`: grupo **Gestão** (Financeiro, CRM, Compras,
  Documentos) e RH em **Rotina**; títulos em `pageTitles`.
- `src/lib/labels.ts`: rótulos e tons de status/estágio/tipo/categoria.
- `src/components/app-shell.tsx`: ícones `Wallet`, `Target`, `ShoppingCart`,
  `FolderOpen`, `IdCard`.
- `src/app/robots.ts`: novas rotas privadas bloqueadas para indexação.
- `src/components/ui/action-feedback.tsx`: feedback padrão de erro/sucesso para
  forms com `useActionState`.

## 10. Validação de entradas

`src/lib/validation/business.ts` centraliza os schemas Zod (datas
`YYYY-MM-DD`, e-mails normalizados, cores `#RRGGBB`, ids opcionais
transformados em `null`, limites de tamanho e teto de 200 itens por pedido).
Valores monetários chegam como texto e são convertidos em centavos nas actions;
totais são recalculados no servidor.

## 11. Testes

- `tests/business-management.test.ts` (33 testes): bloqueio de funcionário,
  revalidação de referências por empresa, baixa/cancelamento condicionais,
  duplicidades, criação de oportunidade, estágio condicional com `closedAt`,
  tags sem vínculo cruzado, numeração de pedido, recebimento único com
  `StockMovement`, transições inválidas, RH/salário fora da auditoria,
  upload/tipos/limite/nome saneado, exclusão por empresa, download 401/403/404 e
  cabeçalhos seguros.
- `tests/tenant-integrity-migrations.test.ts`: contrato SQL da migration
  (índices únicos compostos, FKs de tenancy e membership, novos valores do enum
  e ausência de comandos destrutivos).

## 12. Ambientes testados e limites

- **Local:** suíte completa, typecheck, lint, `prisma validate`,
  `prisma generate`, build e `npm audit`.
- **PostgreSQL 18.7 isolado (WSL, `manageone_staging`):** todas as migrations
  aplicadas com `prisma migrate deploy`; 14 tabelas e 4 valores de enum
  confirmados; 6 inserções cruzadas bloqueadas e caminhos válidos aceitos.
- **GitHub Actions:** `validate` (PostgreSQL 16 descartável + testes + build) e
  CodeQL acompanhados no PR.
- **Preview Vercel / Production:** ver relatório final.
