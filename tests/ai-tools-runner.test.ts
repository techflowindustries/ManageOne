import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Testa o executor real (src/lib/ai/tools.ts) com banco e auditoria simulados.
 * É aqui que se prova que a recusa acontece no backend, antes de tocar dados.
 */
const reminderCreate = vi.fn();
const auditMock = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    reminder: { create: (...args: unknown[]) => reminderCreate(...args) },
    company: { findUnique: vi.fn() },
    companySettings: { findUnique: vi.fn() },
    aiUsage: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

vi.mock("@/lib/audit", () => ({
  audit: (...args: unknown[]) => auditMock(...args),
}));

const { runAiTool } = await import("@/lib/ai/tools");

const ctx = {
  companyId: "empresa_da_sessao",
  userId: "usuario_autenticado",
  role: "PROPRIETARIO" as const,
  moduleAccess: ["AGENDA", "ORCAMENTOS", "CLIENTES", "ESTOQUE", "RELATORIOS"],
  enabledModules: [
    { key: "AGENDA", enabled: true },
    { key: "ORCAMENTOS", enabled: true },
  ],
};

const lembrete = { titulo: "Revisar orçamentos parados", prioridade: "ALTA" as const };

beforeEach(() => {
  reminderCreate.mockReset();
  reminderCreate.mockResolvedValue({ id: "reminder_1", title: lembrete.titulo, dueAt: null });
  auditMock.mockReset();
});

describe("executor de ferramentas", () => {
  it("não escreve sem confirmação e registra a recusa", async () => {
    const result = await runAiTool(ctx, "criar_lembrete", lembrete, { audit: true });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("confirmation_required");
    expect(reminderCreate).not.toHaveBeenCalled();
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.tool.denied", companyId: ctx.companyId, actorUserId: ctx.userId }),
    );
  });

  it("não executa operação proibida nem com confirmação", async () => {
    const result = await runAiTool({ ...ctx, confirmed: true }, "ativar_assinatura", {}, { audit: true });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("blocked_operation");
    expect(reminderCreate).not.toHaveBeenCalled();
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.tool.denied", metadata: expect.objectContaining({ rule: "blocked:financial" }) }),
    );
  });

  it("executa escrita confirmada usando a empresa da sessão", async () => {
    const result = await runAiTool({ ...ctx, confirmed: true }, "criar_lembrete", lembrete, { audit: true });

    expect(result.ok).toBe(true);
    expect(reminderCreate).toHaveBeenCalledTimes(1);
    const arg = reminderCreate.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(arg.data.companyId).toBe(ctx.companyId);
    expect(arg.data.createdById).toBe(ctx.userId);
    expect(arg.data.title).toBe(lembrete.titulo);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.tool.executed", entityId: "criar_lembrete" }),
    );
  });

  it("ignora empresa forjada na entrada e mantém a da sessão", async () => {
    const result = await runAiTool(
      { ...ctx, confirmed: true },
      "criar_lembrete",
      { ...lembrete, companyId: "empresa_invadida" },
      { audit: true },
    );

    expect(result.ok).toBe(false);
    expect(reminderCreate).not.toHaveBeenCalled();
  });

  it("rejeita ferramenta fora da allowlist", async () => {
    const result = await runAiTool({ ...ctx, confirmed: true }, "consultar_banco_direto", {}, { audit: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unknown_tool");
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: "ai.tool.denied" }));
  });

  it("não afirma sucesso quando o banco falha", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reminderCreate.mockRejectedValue(new Error("falha simulada"));
    const result = await runAiTool({ ...ctx, confirmed: true }, "criar_lembrete", lembrete, { audit: true });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("Nenhuma alteração foi feita");
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: "ai.tool.failed" }));
    errorSpy.mockRestore();
  });

  it("não audita segredo nem dados sensíveis", async () => {
    await runAiTool({ ...ctx, confirmed: true }, "criar_lembrete", lembrete, { audit: true });
    const payload = JSON.stringify(auditMock.mock.calls);
    expect(payload).not.toMatch(/gsk_|postgres:\/\/|senha/i);
  });
});
