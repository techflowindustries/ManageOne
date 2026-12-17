import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionState } from "@/lib/action-state";

/**
 * Etapa 7 — actions da tela /inteligencia.
 *
 * Sessão = Empresa A. O banco simulado é estrito: operações só encontram
 * registros quando o filtro inclui o companyId da sessão.
 */

const mocks = vi.hoisted(() => ({
  db: {
    biReport: { deleteMany: vi.fn() },
    biAutomationRule: { create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
  audit: vi.fn(),
  requireModule: vi.fn(),
  createBiReport: vi.fn(),
  revalidatePath: vi.fn(),
  canAccessModule: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => mocks.audit(...args) }));
vi.mock("@/lib/auth/guards", () => ({
  requireModule: (...args: unknown[]) => mocks.requireModule(...args),
}));
vi.mock("@/lib/auth/session", () => ({
  isManager: (role: string) => role === "PROPRIETARIO" || role === "ADMINISTRADOR",
  canAccessModule: (...args: unknown[]) => mocks.canAccessModule(...args),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => mocks.revalidatePath(...args) }));
vi.mock("@/lib/bi/service", () => ({
  createBiReport: (...args: unknown[]) => mocks.createBiReport(...args),
}));

import {
  createBiAutomationAction,
  createBiReportAction,
  deleteBiAutomationAction,
  deleteBiReportAction,
  toggleBiAutomationAction,
} from "@/app/(app)/inteligencia/actions";

const COMPANY_A = "company_a";
const USER_A = "user_a";

type Role = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";

function session(role: Role = "PROPRIETARIO", userId = USER_A) {
  return {
    sessionId: "sess_1",
    user: { id: userId, name: "Usuário", email: "u@example.test" },
    membership: {
      companyId: COMPANY_A,
      userId,
      role,
      moduleAccess: ["RELATORIOS"],
      company: { id: COMPANY_A, modules: [{ key: "RELATORIOS", enabled: true }] },
    },
    subscription: null,
  };
}

function formData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) fd.set(key, value);
  return fd;
}

const AUTOMATION_FORM = {
  name: "Orçamentos parados",
  metric: "ORCAMENTOS_PARADOS",
  operator: "MAIOR_QUE",
  threshold: "3",
  action: "ENVIAR_NOTIFICACAO",
  priority: "ALTA",
  message: "Revisar propostas paradas com o comercial.",
  cooldownHours: "24",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireModule.mockResolvedValue(session());
  mocks.canAccessModule.mockReturnValue(true);
  mocks.createBiReport.mockResolvedValue({ id: "report_1", title: "Fechamento", createdAt: new Date() });
  mocks.db.biReport.deleteMany.mockResolvedValue({ count: 1 });
  mocks.db.biAutomationRule.create.mockResolvedValue({ id: "rule_1" });
  mocks.db.biAutomationRule.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.biAutomationRule.deleteMany.mockResolvedValue({ count: 1 });
});

describe("Etapa 7 — createBiReportAction", () => {
  it("exige módulo RELATORIOS e bloqueia funcionário", async () => {
    mocks.requireModule.mockResolvedValueOnce(session("FUNCIONARIO"));
    const result = await createBiReportAction({} as ActionState, formData({ title: "Fechamento", preset: "mes" }));
    expect(mocks.requireModule).toHaveBeenCalledWith("RELATORIOS");
    expect(result.error).toMatch(/restrita/i);
    expect(mocks.createBiReport).not.toHaveBeenCalled();
  });

  it("valida título e período antes de persistir", async () => {
    const shortTitle = await createBiReportAction({} as ActionState, formData({ title: "x", preset: "mes" }));
    expect(shortTitle.fieldErrors?.title).toBeTruthy();
    expect(mocks.createBiReport).not.toHaveBeenCalled();

    const badPreset = await createBiReportAction({} as ActionState, formData({ title: "Fechamento", preset: "semana" }));
    expect(badPreset.fieldErrors?.preset).toBeTruthy();
    expect(mocks.createBiReport).not.toHaveBeenCalled();
  });

  it("salva o snapshot com companyId/userId da sessão e módulos liberados", async () => {
    const result = await createBiReportAction({} as ActionState, formData({ title: "Fechamento", preset: "90" }));
    expect(result.success).toBeTruthy();
    expect(mocks.createBiReport).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      userId: USER_A,
      title: "Fechamento",
      preset: "90",
      options: { includeFinance: true, includeCrm: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_A,
        actorUserId: USER_A,
        action: "bi.report_created",
        entity: "BiReport",
        entityId: "report_1",
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/inteligencia");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/relatorios");
  });

  it("não envia módulos ao serviço quando não liberados para a empresa", async () => {
    mocks.canAccessModule.mockReturnValue(false);
    await createBiReportAction({} as ActionState, formData({ title: "Fechamento", preset: "mes" }));
    expect(mocks.createBiReport).toHaveBeenCalledWith(
      expect.objectContaining({ options: { includeFinance: false, includeCrm: false } }),
    );
  });
});

describe("Etapa 7 — deleteBiReportAction", () => {
  it("bloqueia funcionário", async () => {
    mocks.requireModule.mockResolvedValueOnce(session("FUNCIONARIO"));
    const result = await deleteBiReportAction({} as ActionState, formData({ reportId: "report_1" }));
    expect(result.error).toMatch(/restrita/i);
    expect(mocks.db.biReport.deleteMany).not.toHaveBeenCalled();
  });

  it("remove somente relatório da própria empresa", async () => {
    const result = await deleteBiReportAction({} as ActionState, formData({ reportId: "report_1" }));
    expect(mocks.db.biReport.deleteMany).toHaveBeenCalledWith({
      where: { id: "report_1", companyId: COMPANY_A },
    });
    expect(result.success).toBeTruthy();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "bi.report_deleted", entityId: "report_1" }),
    );
  });

  it("informa quando o relatório não pertence à empresa da sessão", async () => {
    mocks.db.biReport.deleteMany.mockResolvedValueOnce({ count: 0 });
    const result = await deleteBiReportAction({} as ActionState, formData({ reportId: "report_other" }));
    expect(result.error).toMatch(/não encontrado/i);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("Etapa 7 — automações de BI (actions)", () => {
  it("bloqueia funcionário em criar, pausar e remover", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO"));
    expect((await createBiAutomationAction({} as ActionState, formData(AUTOMATION_FORM))).error).toMatch(/restrita/i);
    expect((await toggleBiAutomationAction({} as ActionState, formData({ ruleId: "rule_1", active: "false" }))).error).toMatch(/restrita/i);
    expect((await deleteBiAutomationAction({} as ActionState, formData({ ruleId: "rule_1" }))).error).toMatch(/restrita/i);
    expect(mocks.db.biAutomationRule.create).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRule.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRule.deleteMany).not.toHaveBeenCalled();
  });

  it("cria automação com limite convertido e metadados da sessão", async () => {
    const result = await createBiAutomationAction({} as ActionState, formData(AUTOMATION_FORM));
    expect(result.success).toBeTruthy();
    expect(mocks.db.biAutomationRule.create).toHaveBeenCalledWith({
      data: {
        companyId: COMPANY_A,
        name: "Orçamentos parados",
        metric: "ORCAMENTOS_PARADOS",
        operator: "MAIOR_QUE",
        threshold: 3,
        action: "ENVIAR_NOTIFICACAO",
        priority: "ALTA",
        message: "Revisar propostas paradas com o comercial.",
        cooldownHours: 24,
        createdById: USER_A,
      },
      select: { id: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_A,
        action: "bi.automation_created",
        entity: "BiAutomationRule",
        entityId: "rule_1",
      }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls[0]?.[0])).not.toContain("Revisar propostas paradas");
  });

  it("converte limite monetário de RECEITA_MES em centavos", async () => {
    const result = await createBiAutomationAction(
      {} as ActionState,
      formData({ ...AUTOMATION_FORM, metric: "RECEITA_MES", threshold: "10.000,50" }),
    );
    expect(result.success).toBeTruthy();
    expect(mocks.db.biAutomationRule.create.mock.calls[0]?.[0]?.data.threshold).toBe(1000050);
  });

  it("recusa limite inválido e cooldown fora de 1–168h", async () => {
    const invalidThreshold = await createBiAutomationAction(
      {} as ActionState,
      formData({ ...AUTOMATION_FORM, metric: "RECEITA_MES", threshold: "abc" }),
    );
    expect(invalidThreshold.fieldErrors?.threshold).toBeTruthy();
    expect(mocks.db.biAutomationRule.create).not.toHaveBeenCalled();

    const invalidCount = await createBiAutomationAction(
      {} as ActionState,
      formData({ ...AUTOMATION_FORM, threshold: "3,5" }),
    );
    expect(invalidCount.fieldErrors?.threshold).toBeTruthy();

    const invalidCooldown = await createBiAutomationAction(
      {} as ActionState,
      formData({ ...AUTOMATION_FORM, cooldownHours: "0" }),
    );
    expect(invalidCooldown.fieldErrors?.cooldownHours).toBeTruthy();
    expect(mocks.db.biAutomationRule.create).not.toHaveBeenCalled();
  });

  it("pausa/reativa apenas automação da empresa da sessão", async () => {
    const paused = await toggleBiAutomationAction(
      {} as ActionState,
      formData({ ruleId: "rule_1", active: "false" }),
    );
    expect(paused.success).toBeTruthy();
    expect(mocks.db.biAutomationRule.updateMany).toHaveBeenCalledWith({
      where: { id: "rule_1", companyId: COMPANY_A },
      data: { active: false },
    });

    mocks.db.biAutomationRule.updateMany.mockResolvedValueOnce({ count: 0 });
    const missing = await toggleBiAutomationAction(
      {} as ActionState,
      formData({ ruleId: "rule_other", active: "true" }),
    );
    expect(missing.error).toMatch(/não encontrada/i);
  });

  it("remove apenas automação da empresa da sessão", async () => {
    const removed = await deleteBiAutomationAction({} as ActionState, formData({ ruleId: "rule_1" }));
    expect(removed.success).toBeTruthy();
    expect(mocks.db.biAutomationRule.deleteMany).toHaveBeenCalledWith({
      where: { id: "rule_1", companyId: COMPANY_A },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "bi.automation_deleted", entityId: "rule_1" }),
    );

    mocks.db.biAutomationRule.deleteMany.mockResolvedValueOnce({ count: 0 });
    const missing = await deleteBiAutomationAction({} as ActionState, formData({ ruleId: "rule_other" }));
    expect(missing.error).toMatch(/não encontrada/i);
  });
});
