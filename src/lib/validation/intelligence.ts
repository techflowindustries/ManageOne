import { z } from "zod";
import { BI_METRIC_UNITS } from "@/lib/bi/analytics";
import { parseMoneyCents } from "@/lib/format";

export const BI_PRESETS = ["mes", "30", "90", "ano"] as const;
export type BiPreset = (typeof BI_PRESETS)[number];

export const BI_AUTOMATION_METRICS = [
  "RECEITA_MES",
  "ORCAMENTOS_PARADOS",
  "ESTOQUE_BAIXO",
  "ORDENS_ATRASADAS",
  "CLIENTES_INATIVOS",
  "CONTAS_VENCIDAS",
] as const;

export const BI_AUTOMATION_OPERATORS = [
  "MAIOR_QUE",
  "MENOR_QUE",
  "MAIOR_OU_IGUAL",
  "MENOR_OU_IGUAL",
] as const;

export const BI_AUTOMATION_ACTIONS = ["CRIAR_LEMBRETE", "ENVIAR_NOTIFICACAO"] as const;
export const BI_AUTOMATION_PRIORITIES = ["BAIXA", "MEDIA", "ALTA", "URGENTE"] as const;

export const biReportSchema = z.object({
  title: z.string().trim().min(2, "Informe um título para o relatório.").max(120, "Título muito longo."),
  preset: z.enum(BI_PRESETS),
});

export const biReportIdSchema = z.object({
  reportId: z.string().trim().min(1, "Relatório inválido.").max(80),
});

export const biAutomationRuleSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome para a automação.").max(120, "Nome muito longo."),
  metric: z.enum(BI_AUTOMATION_METRICS),
  operator: z.enum(BI_AUTOMATION_OPERATORS),
  threshold: z.string().trim().min(1, "Informe o valor de referência.").max(40, "Valor muito longo."),
  action: z.enum(BI_AUTOMATION_ACTIONS),
  priority: z.enum(BI_AUTOMATION_PRIORITIES),
  message: z
    .string()
    .trim()
    .min(3, "Escreva a mensagem da automação.")
    .max(500, "Mensagem muito longa (máximo 500 caracteres)."),
  cooldownHours: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, "Intervalo inválido (use horas inteiras de 1 a 168).")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 168, {
      message: "Intervalo inválido (use horas inteiras de 1 a 168).",
    }),
});

export const biAutomationIdSchema = z.object({
  ruleId: z.string().trim().min(1, "Automação inválida.").max(80),
});

/**
 * Converte o limite digitado para a unidade armazenada: centavos para
 * indicadores monetários e contagem inteira para os demais.
 */
export function parseBiThreshold(metric: string, raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const unit = BI_METRIC_UNITS[metric] ?? "count";
  if (unit === "cents") {
    const cents = parseMoneyCents(trimmed);
    if (cents === null || cents < 0 || cents > 2_147_483_647) return null;
    return cents;
  }
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647) return null;
  return value;
}
