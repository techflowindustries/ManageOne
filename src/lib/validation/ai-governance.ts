import { z } from "zod";
import { SPECIALIZED_AGENT_IDS } from "@/lib/ai/agents/types";

/** Perfis da empresa que podem receber permissão de IA (`CompanyRole`). */
export const AI_PERMISSION_ROLES = ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"] as const;
export type AiPermissionRole = (typeof AI_PERMISSION_ROLES)[number];

export const aiAvailabilitySchema = z.strictObject({
  enabled: z.boolean({ error: "Informe se a IA está habilitada." }),
});

export const aiRolePermissionSchema = z.strictObject({
  role: z.enum(AI_PERMISSION_ROLES, { error: "Perfil inválido." }),
  canUseAi: z.boolean({ error: "Informe a permissão de IA do perfil." }),
});

/**
 * Contrato único do `PATCH /api/ai/agents` e da action `/configuracoes/ia`.
 * `nullable` limpa o override e volta ao valor do catálogo do agente.
 */
export const updateAiAgentConfigSchema = z.strictObject({
  agentId: z.enum(SPECIALIZED_AGENT_IDS, { error: "Agente inválido." }),
  enabled: z.boolean({ error: "Informe se o agente está ativo." }),
  maxTokens: z
    .number({ error: "Máximo de tokens inválido." })
    .int({ error: "Use um número inteiro de tokens." })
    .min(150, { error: "Use no mínimo 150 tokens." })
    .max(1500, { error: "Use no máximo 1500 tokens." })
    .nullable()
    .optional(),
  temperature: z
    .number({ error: "Temperatura inválida." })
    .min(0, { error: "Temperatura mínima: 0." })
    .max(1, { error: "Temperatura máxima: 1." })
    .nullable()
    .optional(),
  contextLimit: z
    .number({ error: "Limite de contexto inválido." })
    .int({ error: "Use um número inteiro no contexto." })
    .min(2, { error: "Use no mínimo 2 no contexto." })
    .max(16, { error: "Use no máximo 16 no contexto." })
    .nullable()
    .optional(),
});

export type AiAvailabilityInput = z.infer<typeof aiAvailabilitySchema>;
export type AiRolePermissionInput = z.infer<typeof aiRolePermissionSchema>;
export type UpdateAiAgentConfigInput = z.infer<typeof updateAiAgentConfigSchema>;
