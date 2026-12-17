import { z } from "zod";

/**
 * Validações da Etapa 8: unidades, vínculo de membros, chaves de API e
 * importação CSV. Endpoints e actions usam sempre estes schemas estritos.
 */

export const API_SCOPES = [
  "CUSTOMERS_READ",
  "APPOINTMENTS_READ",
  "QUOTES_READ",
  "ORDERS_READ",
  "PRODUCTS_READ",
  "REPORTS_READ",
] as const;

export type ApiScopeValue = (typeof API_SCOPES)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .or(z.literal(""));

const unitCode = z
  .string()
  .trim()
  .min(2, "Informe o código da unidade (2 a 20 caracteres).")
  .max(20, "Código muito longo (máximo 20 caracteres).")
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z0-9][A-Z0-9-]*$/.test(value), {
    message: "Use apenas letras, números e hífen no código.",
  });

export const unitSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da unidade.").max(120, "Nome muito longo."),
  code: unitCode,
  phone: optionalText(30),
  address: optionalText(160),
  city: optionalText(80),
  state: z
    .union([
      z.literal(""),
      z
        .string()
        .trim()
        .transform((value) => value.toUpperCase())
        .refine((value) => /^[A-Z]{2}$/.test(value), { message: "Use a sigla do estado com 2 letras (ex.: SP)." }),
    ])
    .optional(),
  active: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

export const unitIdSchema = z.object({
  unitId: z.string().trim().min(1, "Unidade inválida.").max(80),
});

export const assignMemberUnitSchema = z.object({
  membershipId: z.string().trim().min(1, "Membro inválido.").max(80),
  unitId: z.union([z.literal(""), z.string().trim().min(1).max(80)]),
});

export const apiKeySchema = z.object({
  name: z.string().trim().min(2, "Informe um nome para a chave.").max(80, "Nome muito longo."),
  scopes: z
    .array(z.enum(API_SCOPES))
    .min(1, "Selecione pelo menos um escopo.")
    .max(API_SCOPES.length),
});

export const apiKeyIdSchema = z.object({
  keyId: z.string().trim().min(1, "Chave inválida.").max(80),
});

export const importKindSchema = z.enum(["clientes", "produtos"]);
export type ImportKind = z.infer<typeof importKindSchema>;
