import { z } from "zod";

export const optionalId = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable();

const dateField = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe uma data válida.");

const timeField = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}$/, "Informe um horário válido.");

export const customerSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do cliente.").max(120),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  email: z.union([z.string().trim().toLowerCase().email("E-mail inválido."), z.literal("")]).optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
});

export const serviceSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do serviço.").max(120),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  durationMin: z.coerce.number().int().min(5, "Duração mínima de 5 minutos.").max(1440),
  price: z.string().trim().min(1, "Informe o valor."),
});

export const appointmentSchema = z.object({
  customerId: z.string().trim().min(1, "Selecione o cliente."),
  serviceId: optionalId.optional(),
  employeeId: optionalId.optional(),
  date: dateField,
  time: timeField,
  durationMin: z.coerce.number().int().min(5, "Duração mínima de 5 minutos.").max(1440),
  price: z.string().trim().optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
});

export const appointmentStatusSchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["AGENDADO", "CONFIRMADO", "CONCLUIDO", "CANCELADO", "NAO_COMPARECEU"]),
});

export const quoteItemSchema = z.object({
  description: z.string().trim().min(1, "Descrição obrigatória.").max(300),
  quantity: z.coerce.number().positive("Quantidade deve ser maior que zero.").max(100000),
  unitPrice: z.string().trim().min(1, "Informe o valor unitário."),
});

export const quoteSchema = z.object({
  customerId: z.string().trim().min(1, "Selecione o cliente."),
  validUntil: z.union([dateField, z.literal("")]).optional(),
  discount: z.string().trim().optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
  items: z.array(quoteItemSchema).min(1, "Adicione pelo menos um item.").max(200, "Máximo de 200 itens por orçamento."),
});

export const quoteStatusSchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["RASCUNHO", "ENVIADO", "AGUARDANDO", "APROVADO", "RECUSADO", "EXPIRADO"]),
});

export const productSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do produto.").max(120),
  code: z.string().trim().max(40).optional().or(z.literal("")),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  categoryId: optionalId.optional(),
  minStock: z.coerce.number().int().min(0).max(1_000_000),
  cost: z.string().trim().optional(),
  price: z.string().trim().optional(),
  supplier: z.string().trim().max(120).optional().or(z.literal("")),
});

export const stockMovementSchema = z.object({
  productId: z.string().trim().min(1, "Selecione o produto."),
  type: z.enum(["ENTRADA", "SAIDA", "AJUSTE"]),
  quantity: z.coerce.number().int().min(0, "Quantidade inválida.").max(1_000_000),
  reason: z.string().trim().min(3, "Informe o motivo da movimentação.").max(200),
});

export const workOrderSchema = z.object({
  customerId: z.string().trim().min(1, "Selecione o cliente."),
  description: z.string().trim().min(5, "Descreva o serviço.").max(2000),
  assigneeId: optionalId.optional(),
  dueDate: z.union([dateField, z.literal("")]).optional(),
  priority: z.enum(["BAIXA", "MEDIA", "ALTA", "URGENTE"]),
  value: z.string().trim().optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
});

export const workOrderStatusSchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["ABERTA", "EM_ANDAMENTO", "AGUARDANDO", "CONCLUIDA", "CANCELADA"]),
});

export const reminderSchema = z.object({
  title: z.string().trim().min(3, "Informe o título.").max(160),
  description: z.string().trim().max(2000).optional().or(z.literal("")),
  dueDate: z.union([dateField, z.literal("")]).optional(),
  priority: z.enum(["BAIXA", "MEDIA", "ALTA", "URGENTE"]),
  type: z
    .enum(["AGENDAMENTO", "ORCAMENTO", "CLIENTE", "ESTOQUE", "ORDEM", "ASSINATURA", "TAREFA", "GERAL"])
    .default("TAREFA"),
});

export const memberSchema = z.object({
  name: z.string().trim().min(3, "Informe o nome completo.").max(120),
  email: z.string().trim().toLowerCase().email("E-mail inválido."),
  role: z.enum(["ADMINISTRADOR", "FUNCIONARIO"]),
  password: z.string().min(10, "A senha deve ter pelo menos 10 caracteres.").max(200),
  jobTitle: z.string().trim().max(80).optional().or(z.literal("")),
  modules: z
    .array(
      z.enum([
        "AGENDA",
        "ORCAMENTOS",
        "CLIENTES",
        "ESTOQUE",
        "ORDENS",
        "RELATORIOS",
        "IA",
        "FINANCEIRO",
        "CRM",
        "COMPRAS",
        "DOCUMENTOS",
        "WHATSAPP",
      ]),
    )
    .default([]),
});

export const companySettingsSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da empresa.").max(120),
  businessType: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  brandColor: z
    .union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(/^#[0-9a-fA-F]{6}$/, "Use uma cor hexadecimal no formato #RRGGBB."),
    ])
    .optional(),
  allowNegativeStock: z.coerce.boolean().optional(),
  lowStockAlerts: z.coerce.boolean().optional(),
  aiMonthlyLimit: z.coerce.number().int().min(0).max(10000),
  appointmentReminderHours: z.coerce.number().int().min(0).max(168),
});
