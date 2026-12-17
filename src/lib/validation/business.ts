import { z } from "zod";

/**
 * Schemas da Etapa 5 (gestão empresarial): financeiro, CRM, compras, RH e documentos.
 * Valores monetários chegam como texto e são convertidos em centavos nas actions.
 */

export const optionalIdSchema = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

const dateField = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe uma data válida.");

const optionalDateField = z.union([dateField, z.literal("")]).optional();

const optionalEmailField = z
  .union([z.string().trim().toLowerCase().email("E-mail inválido."), z.literal("")])
  .optional();

const MAX_INT = 2_147_483_647;

// ---------------------------- Financeiro ----------------------------

export const financialCategorySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da categoria.").max(80),
  kind: z.enum(["RECEBER", "PAGAR"]),
});

export const costCenterSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do centro de custo.").max(80),
});

export const bankAccountSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da conta.").max(80),
  type: z.enum(["CONTA_CORRENTE", "POUPANCA", "CAIXA", "OUTRO"]),
  openingBalance: z.string().trim().optional(),
});

export const financialEntrySchema = z.object({
  kind: z.enum(["RECEBER", "PAGAR"]),
  description: z.string().trim().min(2, "Descreva a conta.").max(200),
  amount: z.string().trim().min(1, "Informe o valor."),
  dueDate: dateField,
  categoryId: optionalIdSchema,
  costCenterId: optionalIdSchema,
  bankAccountId: optionalIdSchema,
  customerId: optionalIdSchema,
  supplierId: optionalIdSchema,
});

// ---------------------------- CRM ----------------------------

export const crmOpportunitySchema = z.object({
  customerId: z.string().trim().min(1, "Selecione o cliente."),
  title: z.string().trim().min(3, "Informe o título da oportunidade.").max(160),
  value: z.string().trim().optional(),
  probability: z.coerce.number().int().min(0, "Probabilidade entre 0 e 100.").max(100, "Probabilidade entre 0 e 100."),
  expectedCloseDate: optionalDateField,
  source: z.string().trim().max(80).optional().or(z.literal("")),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
  ownerId: optionalIdSchema,
});

export const crmStageSchema = z.object({
  id: z.string().trim().min(1),
  stage: z.enum(["NOVO", "CONTATO_FEITO", "PROPOSTA", "NEGOCIACAO", "GANHO", "PERDIDO"]),
});

export const customerTagSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da tag.").max(40),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use uma cor no formato #RRGGBB.")
    .default("#2563eb"),
});

export const customerTagLinkSchema = z.object({
  customerId: z.string().trim().min(1),
  tagId: z.string().trim().min(1),
});

// ---------------------------- Compras ----------------------------

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do fornecedor.").max(120),
  document: z.string().trim().max(30).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  email: optionalEmailField,
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

export const purchaseOrderItemSchema = z.object({
  productId: optionalIdSchema,
  description: z.string().trim().min(1, "Descreva o item.").max(300),
  quantity: z.coerce.number().int().min(1, "Quantidade mínima de 1.").max(1_000_000),
  unitCost: z.string().trim().min(1, "Informe o custo unitário."),
});

export const purchaseOrderSchema = z.object({
  supplierId: z.string().trim().min(1, "Selecione o fornecedor."),
  expectedDate: optionalDateField,
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
  items: z
    .array(purchaseOrderItemSchema)
    .min(1, "Adicione pelo menos um item.")
    .max(200, "Máximo de 200 itens por pedido."),
});

export const purchaseOrderStatusSchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["RASCUNHO", "ENVIADO", "RECEBIDO", "CANCELADO"]),
});

// ---------------------------- RH ----------------------------

export const departmentSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do departamento.").max(80),
});

export const positionSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do cargo.").max(80),
  departmentId: optionalIdSchema,
  description: z.string().trim().max(1000).optional().or(z.literal("")),
});

export const employeeProfileSchema = z.object({
  userId: z.string().trim().min(1, "Selecione o colaborador."),
  departmentId: optionalIdSchema,
  positionId: optionalIdSchema,
  admissionDate: optionalDateField,
  terminationDate: optionalDateField,
  contractType: z.enum(["CLT", "PJ", "AUTONOMO", "ESTAGIO", "OUTRO"]),
  salary: z.string().trim().optional(),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

// ---------------------------- Documentos ----------------------------

export const documentSchema = z.object({
  title: z.string().trim().min(2, "Informe o título do documento.").max(160),
  category: z.enum(["CONTRATO", "FISCAL", "RH", "CLIENTE", "OUTRO"]),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  expiryDate: optionalDateField,
});

export { MAX_INT as BUSINESS_MAX_INT };
