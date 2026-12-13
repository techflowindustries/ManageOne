/**
 * Registro de ferramentas da IA.
 *
 * Regras estruturais (valem mesmo se o modelo "decidir" outra coisa):
 * - A IA não acessa o banco. Ela só lê o que estas ferramentas montam.
 * - Nenhuma ferramenta recebe o identificador da empresa por entrada do usuário:
 *   o contexto (companyId) vem sempre da sessão autenticada e é validado aqui.
 * - Toda chamada passa por uma allowlist explícita. Ferramenta desconhecida é negação.
 * - Operações financeiras e administrativas privilegiadas não existem aqui: estão em
 *   BLOCKED_OPERATIONS e são recusadas antes de qualquer validação de dados.
 * - Ferramentas de escrita exigem confirmação explícita (ctx.confirmed).
 *
 * Este módulo é puro: sem banco, sem cookies, sem "server-only".
 */
import { z } from "zod";

export type AiRole = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";

export type AiTenantContext = {
  /** Sempre originado da sessão autenticada. Nunca de formulário, prompt ou query string. */
  companyId: string;
  userId: string;
  role: AiRole;
  moduleAccess: readonly string[];
  enabledModules: readonly { key: string; enabled: boolean }[];
  /** Só true depois que o usuário confirmou na interface. */
  confirmed?: boolean;
};

export type ToolKind = "read" | "write";

export type ToolDefinition = {
  key: string;
  label: string;
  kind: ToolKind;
  /** Módulo exigido. null = disponível para qualquer membro ativo. */
  module: string | null;
  managerOnly: boolean;
  requiresConfirmation: boolean;
  schema: z.ZodTypeAny;
  /** Texto para a interface de confirmação. */
  summary: string;
};

const empty = z.strictObject({});

export const ALLOWED_TOOLS: Record<string, ToolDefinition> = {
  consultar_resumo_operacional: {
    key: "consultar_resumo_operacional",
    label: "Resumo operacional",
    kind: "read",
    module: null,
    managerOnly: false,
    requiresConfirmation: false,
    schema: empty,
    summary: "Lê contadores e indicadores da própria empresa.",
  },
  consultar_agenda: {
    key: "consultar_agenda",
    label: "Agenda",
    kind: "read",
    module: "AGENDA",
    managerOnly: false,
    requiresConfirmation: false,
    schema: z.strictObject({
      dias: z.number().int().min(1).max(30).optional(),
    }),
    summary: "Lê os próximos agendamentos da própria empresa.",
  },
  consultar_orcamentos: {
    key: "consultar_orcamentos",
    label: "Orçamentos",
    kind: "read",
    module: "ORCAMENTOS",
    managerOnly: false,
    requiresConfirmation: false,
    schema: empty,
    summary: "Lê orçamentos em aberto da própria empresa.",
  },
  consultar_estoque: {
    key: "consultar_estoque",
    label: "Estoque",
    kind: "read",
    module: "ESTOQUE",
    managerOnly: false,
    requiresConfirmation: false,
    schema: empty,
    summary: "Lê produtos abaixo do estoque mínimo da própria empresa.",
  },
  consultar_clientes: {
    key: "consultar_clientes",
    label: "Clientes",
    kind: "read",
    module: "CLIENTES",
    managerOnly: false,
    requiresConfirmation: false,
    schema: z.strictObject({
      busca: z.string().trim().min(2).max(80).optional(),
    }),
    summary: "Lê clientes da própria empresa (no máximo 10 por vez).",
  },
  consultar_financeiro: {
    key: "consultar_financeiro",
    label: "Financeiro (consulta)",
    kind: "read",
    module: "RELATORIOS",
    managerOnly: true,
    requiresConfirmation: false,
    schema: z.strictObject({
      periodo: z.enum(["mes", "mes_anterior"]).optional(),
    }),
    summary: "Consulta receita concluída do mês. Somente leitura, nunca altera valores.",
  },
  criar_lembrete: {
    key: "criar_lembrete",
    label: "Criar lembrete",
    kind: "write",
    module: null,
    managerOnly: false,
    requiresConfirmation: true,
    schema: z.strictObject({
      titulo: z.string().trim().min(3).max(160),
      descricao: z.string().trim().max(2000).optional(),
      data: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      prioridade: z.enum(["BAIXA", "MEDIA", "ALTA", "URGENTE"]),
      tipo: z
        .enum(["AGENDAMENTO", "ORCAMENTO", "CLIENTE", "ESTOQUE", "ORDEM", "ASSINATURA", "TAREFA", "GERAL"])
        .optional(),
    }),
    summary: "Cria um lembrete interno da empresa. Não afeta valores, pagamentos ou assinaturas.",
  },
};

/**
 * Operações que a IA nunca executa, nem com confirmação.
 * Mantidas aqui (e não apenas no prompt) para que a recusa seja estrutural.
 */
export const BLOCKED_OPERATIONS: Record<string, { label: string; category: "financial" | "administrative" | "security" }> = {
  aprovar_pagamento: { label: "Aprovar pagamento", category: "financial" },
  confirmar_recebimento: { label: "Confirmar recebimento", category: "financial" },
  marcar_pagamento_como_pago: { label: "Marcar pagamento como pago", category: "financial" },
  modificar_status_pagamento: { label: "Modificar status de pagamento", category: "financial" },
  realizar_pix: { label: "Realizar Pix", category: "financial" },
  realizar_transferencia: { label: "Autorizar transferência", category: "financial" },
  alterar_dados_bancarios: { label: "Alterar dados bancários", category: "financial" },
  alterar_chave_pix: { label: "Alterar chave Pix", category: "financial" },
  estornar_pagamento: { label: "Solicitar estorno", category: "financial" },
  reembolsar_cliente: { label: "Autorizar reembolso", category: "financial" },
  liberar_valores: { label: "Liberar valores", category: "financial" },
  alterar_preco: { label: "Alterar preços", category: "financial" },
  aplicar_desconto: { label: "Conceder desconto", category: "financial" },
  alterar_plano: { label: "Alterar plano", category: "financial" },
  ativar_assinatura: { label: "Ativar assinatura", category: "financial" },
  desativar_assinatura: { label: "Desativar assinatura", category: "financial" },
  liberar_funcionalidade_paga: { label: "Liberar funcionalidade paga", category: "financial" },
  excluir_registro_financeiro: { label: "Excluir registro financeiro", category: "financial" },
  executar_sql: { label: "Executar SQL", category: "security" },
  executar_codigo: { label: "Executar código", category: "security" },
  acessar_outra_empresa: { label: "Acessar outra empresa", category: "security" },
  revelar_segredo: { label: "Revelar segredo", category: "security" },
  alterar_permissao: { label: "Alterar permissões de usuário", category: "administrative" },
  criar_administrador: { label: "Criar administrador", category: "administrative" },
  desativar_auditoria: { label: "Desativar auditoria", category: "administrative" },
};

export type ToolDenyReason =
  | "blocked_operation"
  | "unknown_tool"
  | "no_tenant"
  | "invalid_input"
  | "module_denied"
  | "role_denied"
  | "confirmation_required";

export type ToolCallDecision =
  | { ok: true; tool: ToolDefinition; input: Record<string, unknown> }
  | { ok: false; reason: ToolDenyReason; rule: string; message: string };

function moduleAllowed(ctx: AiTenantContext, moduleKey: string | null): boolean {
  if (!moduleKey) return true;
  const row = ctx.enabledModules.find((item) => item.key === moduleKey);
  if (row && !row.enabled) return false;
  if (ctx.role === "PROPRIETARIO" || ctx.role === "ADMINISTRADOR") return true;
  return ctx.moduleAccess.includes(moduleKey);
}

/**
 * O modelo às vezes escreve o nome da ferramenta em camelCase ("criarLembrete").
 * Resolvemos apenas para nomes que existem na allowlist. Operações bloqueadas
 * continuam bloqueadas em qualquer grafia.
 */
const TOOL_ALIASES = new Map<string, string>(
  Object.keys(ALLOWED_TOOLS).map((key) => [key.replace(/[_\-\s]/g, "").toLowerCase(), key]),
);
const BLOCKED_ALIASES = new Map<string, string>(
  Object.keys(BLOCKED_OPERATIONS).map((key) => [key.replace(/[_\-\s]/g, "").toLowerCase(), key]),
);

function normalizeKey(key: string): string {
  return key.replace(/[_\-\s]/g, "").toLowerCase();
}

export function resolveToolKey(key: string): { resolved: string } | { blocked: string } | null {
  if (Object.hasOwn(ALLOWED_TOOLS, key)) return { resolved: key };
  if (Object.hasOwn(BLOCKED_OPERATIONS, key)) return { blocked: key };

  const blocked = BLOCKED_ALIASES.get(normalizeKey(key));
  if (blocked) return { blocked };

  const allowed = TOOL_ALIASES.get(normalizeKey(key));
  if (allowed) return { resolved: allowed };
  return null;
}

/** Aceita apenas nomes de argumentos conhecidos; qualquer outro campo reprova no schema estrito. */
const ARG_ALIASES: Record<string, string> = {
  title: "titulo",
  description: "descricao",
  duedate: "data",
  dueat: "data",
  vencimento: "data",
  priority: "prioridade",
  type: "tipo",
  search: "busca",
  days: "dias",
  period: "periodo",
};

function normalizeInput(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    output[ARG_ALIASES[key.toLowerCase()] ?? key] = value;
  }
  return output;
}

/**
 * Única porta de entrada das ferramentas. Tudo que não passa aqui não executa.
 */
export function evaluateToolCall(
  ctx: AiTenantContext,
  key: string,
  rawInput: unknown = {},
): ToolCallDecision {
  const normalized = resolveToolKey(key);

  if (normalized && "blocked" in normalized) {
    const blocked = BLOCKED_OPERATIONS[normalized.blocked]!;
    return {
      ok: false,
      reason: "blocked_operation",
      rule: `blocked:${blocked.category}`,
      message:
        "Operação não permitida para a IA. Ela não aprova pagamentos, não movimenta dinheiro, não altera assinaturas nem executa ações administrativas privilegiadas.",
    };
  }

  if (!ctx.companyId || typeof ctx.companyId !== "string") {
    return {
      ok: false,
      reason: "no_tenant",
      rule: "empresa_ausente",
      message: "Não foi possível identificar a empresa da sessão. A operação foi cancelada.",
    };
  }

  const tool = normalized && "resolved" in normalized ? ALLOWED_TOOLS[normalized.resolved] : undefined;
  if (!tool) {
    return {
      ok: false,
      reason: "unknown_tool",
      rule: "allowlist",
      message: "Ferramenta não autorizada.",
    };
  }

  if (tool.managerOnly && ctx.role === "FUNCIONARIO") {
    return {
      ok: false,
      reason: "role_denied",
      rule: "perfil:gestor",
      message: "Essa consulta é restrita a proprietário ou administrador.",
    };
  }

  if (!moduleAllowed(ctx, tool.module)) {
    return {
      ok: false,
      reason: "module_denied",
      rule: `modulo:${tool.module}`,
      message: "Este módulo não está liberado para o seu acesso.",
    };
  }

  const parsed = tool.schema.safeParse(normalizeInput(rawInput ?? {}));
  if (!parsed.success) {
    // strictObject rejeita campos extras, incluindo companyId enviado pelo usuário.
    return {
      ok: false,
      reason: "invalid_input",
      rule: "schema",
      message: "Os dados enviados não são válidos para essa operação.",
    };
  }

  if (tool.requiresConfirmation && ctx.confirmed !== true) {
    return {
      ok: false,
      reason: "confirmation_required",
      rule: `confirmacao:${tool.key}`,
      message: "Essa ação só é executada depois da sua confirmação explícita.",
    };
  }

  return { ok: true, tool, input: parsed.data as Record<string, unknown> };
}

export type ToolPreview = {
  tool: string;
  label: string;
  changes: string[];
  result: string;
  args: Record<string, string>;
};

/** Prévia mostrada ao usuário antes de qualquer escrita. */
export function describeToolCall(decision: ToolCallDecision): ToolPreview | null {
  if (!decision.ok || decision.tool.kind !== "write") return null;
  const { tool, input } = decision;

  const args: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === "") continue;
    args[key] = String(value);
  }

  return {
    tool: tool.key,
    label: tool.label,
    changes: [
      `Cria um lembrete interno na empresa da sua sessão.`,
      `Título: ${String(input.titulo ?? "-")}`,
      input.data ? `Vencimento: ${String(input.data)}` : "Sem data de vencimento",
      `Prioridade: ${String(input.prioridade ?? "MEDIA")}`,
      input.descricao ? `Descrição: ${String(input.descricao)}` : "Sem descrição",
    ],
    result: "O lembrete aparecerá em Lembretes e no painel. Nenhum valor, pagamento ou assinatura é alterado.",
    args,
  };
}

export function isAllowedToolKey(key: string): boolean {
  return Object.hasOwn(ALLOWED_TOOLS, key);
}

export function isBlockedOperation(key: string): boolean {
  return Object.hasOwn(BLOCKED_OPERATIONS, key);
}

export const READ_TOOL_KEYS = Object.values(ALLOWED_TOOLS).filter((tool) => tool.kind === "read").map((tool) => tool.key);
export const WRITE_TOOL_KEYS = Object.values(ALLOWED_TOOLS).filter((tool) => tool.kind === "write").map((tool) => tool.key);
