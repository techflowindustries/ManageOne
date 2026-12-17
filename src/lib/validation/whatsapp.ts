import { z } from "zod";

const phoneNumberIdField = z
  .string()
  .trim()
  .min(5, "Informe o Phone Number ID.")
  .max(80, "Phone Number ID muito longo.")
  .regex(/^[A-Za-z0-9_-]+$/, "Phone Number ID inválido.");

export const whatsAppAccountSchema = z.object({
  phoneNumberId: phoneNumberIdField,
  businessAccountId: z
    .string()
    .trim()
    .max(80, "Business Account ID muito longo.")
    .regex(/^[A-Za-z0-9_-]*$/, "Business Account ID inválido.")
    .optional()
    .or(z.literal("")),
  displayPhoneNumber: z
    .string()
    .trim()
    .max(30, "Telefone muito longo.")
    .regex(/^[0-9+()\-\s]*$/, "Telefone inválido.")
    .optional()
    .or(z.literal("")),
  accessToken: z.string().trim().max(4096, "Access token muito longo.").optional().or(z.literal("")),
  verifyToken: z.string().trim().max(200, "Verify token muito longo.").optional().or(z.literal("")),
});

export const whatsAppMessageSchema = z.object({
  conversationId: z.string().trim().min(1, "Selecione a conversa.").max(80),
  text: z
    .string()
    .trim()
    .min(1, "Digite a mensagem.")
    .max(4096, "A mensagem deve ter no máximo 4096 caracteres."),
});

export const whatsAppConversationSchema = z.object({
  conversationId: z.string().trim().min(1, "Conversa inválida.").max(80),
});

export const whatsAppAutomationSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da automação.").max(120),
  trigger: z.enum(["PRIMEIRA_MENSAGEM", "PALAVRA_CHAVE"]),
  keywords: z.string().trim().max(600, "Lista de palavras-chave muito longa.").optional().or(z.literal("")),
  replyText: z
    .string()
    .trim()
    .min(1, "Informe a resposta automática.")
    .max(4096, "A resposta deve ter no máximo 4096 caracteres."),
});

export const whatsAppAutomationIdSchema = z.object({
  automationId: z.string().trim().min(1, "Automação inválida.").max(80),
});

/** Divide palavras-chave por vírgula ou quebra de linha, sem duplicatas. */
export function parseWhatsAppKeywords(raw: string): string[] {
  const parts = raw
    .split(/[\n,;]+/)
    .map((part) => part.trim().slice(0, 60))
    .filter((part) => part.length > 0);
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    // Deduplica ignorando acentos/maiúsculas, igual à comparação em runtime.
    const key = part
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(part);
    if (unique.length >= 20) break;
  }
  return unique;
}
