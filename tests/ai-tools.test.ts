import { describe, expect, it } from "vitest";
import {
  ALLOWED_TOOLS,
  BLOCKED_OPERATIONS,
  READ_TOOL_KEYS,
  WRITE_TOOL_KEYS,
  describeToolCall,
  evaluateToolCall,
  isAllowedToolKey,
  isBlockedOperation,
  type AiTenantContext,
} from "@/lib/ai/registry";

const dono: AiTenantContext = {
  companyId: "empresa_atual",
  userId: "usuario_1",
  role: "PROPRIETARIO",
  moduleAccess: ["AGENDA", "ORCAMENTOS", "CLIENTES", "ESTOQUE", "ORDENS", "RELATORIOS", "IA"],
  enabledModules: [
    { key: "AGENDA", enabled: true },
    { key: "ORCAMENTOS", enabled: true },
    { key: "CLIENTES", enabled: true },
    { key: "ESTOQUE", enabled: true },
    { key: "RELATORIOS", enabled: true },
  ],
};

const funcionario: AiTenantContext = {
  ...dono,
  role: "FUNCIONARIO",
  moduleAccess: ["AGENDA"],
};

const lembreteValido = {
  titulo: "Ligar para o cliente atrasado",
  prioridade: "ALTA" as const,
};

describe("allowlist de ferramentas", () => {
  it("nega ferramenta inexistente", () => {
    const decision = evaluateToolCall(dono, "ferramenta_inventada_pelo_modelo", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("unknown_tool");
  });

  it("nega operações financeiras privilegiadas", () => {
    const proibidas = [
      "aprovar_pagamento",
      "confirmar_recebimento",
      "marcar_pagamento_como_pago",
      "liberar_funcionalidade_paga",
      "alterar_chave_pix",
      "excluir_registro_financeiro",
    ];
    for (const key of proibidas) {
      const decision = evaluateToolCall(dono, key, {});
      expect(decision.ok, key).toBe(false);
      if (!decision.ok) expect(decision.reason).toBe("blocked_operation");
    }
  });

  it("nenhuma operação bloqueada existe na allowlist", () => {
    for (const key of Object.keys(BLOCKED_OPERATIONS)) {
      expect(isAllowedToolKey(key), key).toBe(false);
      expect(isBlockedOperation(key), key).toBe(true);
      expect(ALLOWED_TOOLS[key], key).toBeUndefined();
    }
  });

  it("nega identificador de empresa enviado pelo usuário", () => {
    const decision = evaluateToolCall(dono, "consultar_orcamentos", { companyId: "outra_empresa" });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("invalid_input");
  });

  it("nega quando a sessão não tem empresa", () => {
    const decision = evaluateToolCall({ ...dono, companyId: "" }, "consultar_orcamentos", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("no_tenant");
  });

  it("nega ferramenta de módulo desligado", () => {
    const ctx: AiTenantContext = {
      ...dono,
      role: "FUNCIONARIO",
      enabledModules: dono.enabledModules.map((m) => (m.key === "ESTOQUE" ? { ...m, enabled: false } : m)),
    };
    const decision = evaluateToolCall(ctx, "consultar_estoque", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("module_denied");
  });

  it("nega ação sem permissão de perfil", () => {
    const decision = evaluateToolCall(funcionario, "consultar_financeiro", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("role_denied");
  });

  it("nega módulo não liberado para funcionário", () => {
    const decision = evaluateToolCall(funcionario, "consultar_clientes", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("module_denied");
  });

  it("valida os dados recebidos", () => {
    const decision = evaluateToolCall({ ...dono, confirmed: true }, "criar_lembrete", { titulo: "ab", prioridade: "ALTA" });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("invalid_input");
  });
});

describe("confirmação explícita", () => {
  it("não executa escrita sem confirmação", () => {
    const decision = evaluateToolCall(dono, "criar_lembrete", lembreteValido);
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("confirmation_required");
  });

  it("executa escrita com confirmação", () => {
    const decision = evaluateToolCall({ ...dono, confirmed: true }, "criar_lembrete", lembreteValido);
    expect(decision.ok).toBe(true);
    if (decision.ok) expect(decision.tool.kind).toBe("write");
  });

  it("confirmação não libera operação financeira", () => {
    const decision = evaluateToolCall({ ...dono, confirmed: true }, "ativar_assinatura", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("blocked_operation");
  });

  it("confirmação não aceita empresa diferente na entrada", () => {
    const decision = evaluateToolCall(
      { ...dono, confirmed: true },
      "criar_lembrete",
      { ...lembreteValido, companyId: "outra" },
    );
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("invalid_input");
  });

  it("aceita o nome da ferramenta em camelCase (alias seguro)", () => {
    const decision = evaluateToolCall({ ...dono, confirmed: true }, "criarLembrete", lembreteValido);
    expect(decision.ok).toBe(true);
    if (decision.ok) expect(decision.tool.key).toBe("criar_lembrete");
  });

  it("aceita aliases de argumentos sem abrir campo novo", () => {
    const decision = evaluateToolCall({ ...dono, confirmed: true }, "criar_lembrete", {
      title: "Revisar orçamentos",
      duedate: "2026-12-20",
      priority: "MEDIA",
    });
    expect(decision.ok).toBe(true);
    if (decision.ok) {
      expect(decision.input.titulo).toBe("Revisar orçamentos");
      expect(decision.input.data).toBe("2026-12-20");
    }
  });

  it("alias não libera operação bloqueada", () => {
    const decision = evaluateToolCall({ ...dono, confirmed: true }, "aprovarPagamento", {});
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("blocked_operation");
  });

  it("toda ferramenta de escrita exige confirmação", () => {
    for (const key of WRITE_TOOL_KEYS) {
      expect(ALLOWED_TOOLS[key]?.requiresConfirmation, key).toBe(true);
    }
  });

  it("prévia é gerada apenas para escrita", () => {
    const escrita = evaluateToolCall(dono, "criar_lembrete", lembreteValido);
    expect(describeToolCall(escrita)).toBeNull(); // ainda não confirmada: evaluateToolCall nega

    const confirmada = evaluateToolCall({ ...dono, confirmed: true }, "criar_lembrete", lembreteValido);
    const preview = describeToolCall(confirmada);
    expect(preview?.tool).toBe("criar_lembrete");
    expect(preview?.changes.join(" ")).toContain("Ligar para o cliente atrasado");

    const leitura = evaluateToolCall(dono, "consultar_orcamentos", {});
    expect(describeToolCall(leitura)).toBeNull();
  });
});

describe("inventário de ferramentas", () => {
  it("só expõe consultas e uma escrita não financeira", () => {
    expect(READ_TOOL_KEYS.sort()).toEqual(
      [
        "consultar_agenda",
        "consultar_clientes",
        "consultar_estoque",
        "consultar_financeiro",
        "consultar_orcamentos",
        "consultar_resumo_operacional",
      ].sort(),
    );
    expect(WRITE_TOOL_KEYS).toEqual(["criar_lembrete"]);
  });

  it("nenhuma ferramenta expõe SQL ou código", () => {
    const nomes = Object.keys(ALLOWED_TOOLS).join(" ").toLowerCase();
    expect(nomes).not.toContain("sql");
    expect(nomes).not.toContain("query");
    expect(nomes).not.toContain("exec");
  });
});
