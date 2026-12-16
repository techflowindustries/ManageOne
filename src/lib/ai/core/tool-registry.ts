/**
 * Infraestrutura de Registro de Ferramentas (Tool Registry) do Manage One Intelligence Core.
 *
 * ETAPA 1:
 * - Fornece a estrutura completa para registrar, validar e governar ferramentas
 *   internas do Manage One nas próximas etapas.
 * - Cada ferramenta possui: identificador, nome, descrição, parâmetros aceitos
 *   (schema Zod), permissões necessárias, nível de risco, necessidade de aprovação
 *   e função executora.
 * - Não habilita ferramentas que alterem dados nesta etapa.
 * - Bloqueia estruturalmente SQL arbitrário, execução de código e acesso irrestrito ao banco.
 */
import type { z } from "zod";
import { BLOCKED_OPERATIONS, type AiRole, type AiTenantContext } from "@/lib/ai/registry";

export type ToolRiskLevel = "low" | "medium" | "high" | "critical";

export type ToolPermissions = {
  roles: readonly AiRole[];
  module: string | null;
};

export type RegisteredTool<TInput = Record<string, unknown>, TOutput = unknown> = {
  id: string;
  name: string;
  description: string;
  parametersSchema: z.ZodType<TInput>;
  requiredPermissions: ToolPermissions;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  mutatesData: boolean;
  enabled: boolean;
  execute: (ctx: AiTenantContext, input: TInput) => Promise<TOutput>;
};

export type ToolExecutionOutcome<TOutput = unknown> =
  | { ok: true; toolId: string; data: TOutput }
  | {
      ok: false;
      toolId: string;
      reason:
        | "blocked_operation"
        | "not_found"
        | "disabled"
        | "mutation_disabled_stage1"
        | "role_denied"
        | "module_denied"
        | "invalid_parameters"
        | "approval_required"
        | "execution_error";
      message: string;
    };

const FORBIDDEN_TOOL_ID_PATTERNS = [
  /sql/i,
  /query_raw/i,
  /exec/i,
  /eval/i,
  /shell/i,
  /bash/i,
  /powershell/i,
  /delete_all/i,
  /drop_table/i,
  /bypass/i,
];

function isForbiddenToolId(id: string): boolean {
  if (Object.hasOwn(BLOCKED_OPERATIONS, id)) return true;
  return FORBIDDEN_TOOL_ID_PATTERNS.some((pattern) => pattern.test(id));
}

function hasModulePermission(ctx: AiTenantContext, moduleKey: string | null): boolean {
  if (!moduleKey) return true;
  const mod = ctx.enabledModules.find((m) => m.key === moduleKey);
  if (mod && !mod.enabled) return false;
  if (ctx.role === "PROPRIETARIO" || ctx.role === "ADMINISTRADOR") return true;
  return ctx.moduleAccess.includes(moduleKey);
}

export class IntelligenceToolRegistry {
  private readonly tools = new Map<string, RegisteredTool<unknown, unknown>>();
  private readonly allowDataMutations: boolean;

  /**
   * Por padrão (`allowDataMutations = false`), a Etapa 1 impede execução de
   * ferramentas que alterem dados mesmo que sejam registradas no catálogo.
   */
  constructor(options: { allowDataMutations?: boolean } = {}) {
    this.allowDataMutations = options.allowDataMutations ?? false;
  }

  register<TInput, TOutput>(tool: RegisteredTool<TInput, TOutput>): void {
    if (!tool.id || isForbiddenToolId(tool.id)) {
      throw new Error(`Identificador de ferramenta proibido pela política de segurança: "${tool.id}"`);
    }
    this.tools.set(tool.id, tool as RegisteredTool<unknown, unknown>);
  }

  unregister(toolId: string): boolean {
    return this.tools.delete(toolId);
  }

  get(toolId: string): RegisteredTool<unknown, unknown> | null {
    return this.tools.get(toolId) ?? null;
  }

  list(): Array<Omit<RegisteredTool<unknown, unknown>, "execute" | "parametersSchema">> {
    return Array.from(this.tools.values()).map(
      ({ execute: _exec, parametersSchema: _schema, ...meta }) => {
        void _exec;
        void _schema;
        return meta;
      },
    );
  }

  async execute(
    ctx: AiTenantContext,
    toolId: string,
    rawInput: unknown = {},
    options: { approved?: boolean } = {},
  ): Promise<ToolExecutionOutcome> {
    if (isForbiddenToolId(toolId)) {
      return {
        ok: false,
        toolId,
        reason: "blocked_operation",
        message: "Operação proibida pela política de segurança da IA.",
      };
    }

    const tool = this.tools.get(toolId);
    if (!tool) {
      return {
        ok: false,
        toolId,
        reason: "not_found",
        message: "Ferramenta não registrada na allowlist.",
      };
    }

    if (!tool.enabled) {
      return {
        ok: false,
        toolId,
        reason: "disabled",
        message: "Ferramenta desativada nesta etapa.",
      };
    }

    if (tool.mutatesData && !this.allowDataMutations) {
      return {
        ok: false,
        toolId,
        reason: "mutation_disabled_stage1",
        message: "Ferramentas que alteram dados estão bloqueadas nesta etapa da infraestrutura.",
      };
    }

    if (!tool.requiredPermissions.roles.includes(ctx.role)) {
      return {
        ok: false,
        toolId,
        reason: "role_denied",
        message: "Seu perfil não tem permissão para utilizar esta ferramenta.",
      };
    }

    if (!hasModulePermission(ctx, tool.requiredPermissions.module)) {
      return {
        ok: false,
        toolId,
        reason: "module_denied",
        message: "Este módulo não está liberado para o seu acesso.",
      };
    }

    const parsed = tool.parametersSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        toolId,
        reason: "invalid_parameters",
        message: "Parâmetros inválidos para a ferramenta solicitada.",
      };
    }

    if (tool.requiresApproval && options.approved !== true) {
      return {
        ok: false,
        toolId,
        reason: "approval_required",
        message: "Esta operação exige aprovação explícita antes da execução.",
      };
    }

    try {
      const data = await tool.execute(ctx, parsed.data);
      return { ok: true, toolId, data };
    } catch (error) {
      console.error("[intelligence:tools] erro ao executar ferramenta", {
        toolId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return {
        ok: false,
        toolId,
        reason: "execution_error",
        message: "Não foi possível executar a ferramenta no momento.",
      };
    }
  }
}

/** Instância padrão da Etapa 1: mutação de dados desabilitada estruturalmente. */
export const defaultToolRegistry = new IntelligenceToolRegistry({ allowDataMutations: false });
