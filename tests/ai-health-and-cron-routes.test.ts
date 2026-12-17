import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import type { AiHealthReport } from "@/lib/ai/core/types";

const getSessionMock = vi.hoisted(() => vi.fn());
const getAiHealthReportMock = vi.hoisted(() => vi.fn());
const emitAiHealthAlertsMock = vi.hoisted(() => vi.fn());
const emitAiHealthAlertsForAllCompaniesMock = vi.hoisted(() => vi.fn());
const expireOverdueApprovalsMock = vi.hoisted(() => vi.fn());
const recoverStuckOperationsMock = vi.hoisted(() => vi.fn());
const runDueSchedulesMock = vi.hoisted(() => vi.fn());
const runBiAutomationsMock = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));

vi.mock("@/lib/config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/config")>("@/lib/config");
  return { ...actual, CRON_SECRET: "cron_secret_for_tests_1234567890" };
});

vi.mock("@/lib/auth/session", () => ({
  getSession: () => getSessionMock(),
}));

vi.mock("@/lib/services/ai", () => ({
  aiContextFromSession: (session: {
    user: { id: string };
    membership: {
      companyId: string;
      role: string;
      moduleAccess: string[];
      company: { modules: { key: string; enabled: boolean }[] };
    };
  }) => ({
    companyId: session.membership.companyId,
    userId: session.user.id,
    role: session.membership.role,
    moduleAccess: session.membership.moduleAccess,
    enabledModules: session.membership.company.modules,
  }),
  getAiUsage: vi.fn(),
}));

vi.mock("@/lib/ai/core/health", () => ({
  getAiHealthReport: (...args: unknown[]) => getAiHealthReportMock(...args),
  emitAiHealthAlerts: (...args: unknown[]) => emitAiHealthAlertsMock(...args),
  emitAiHealthAlertsForAllCompanies: (...args: unknown[]) =>
    emitAiHealthAlertsForAllCompaniesMock(...args),
}));

vi.mock("@/lib/ai/autonomous", () => ({
  autonomousOperationsEngine: {
    expireOverdueApprovals: (...args: unknown[]) => expireOverdueApprovalsMock(...args),
    recoverStuckOperations: (...args: unknown[]) => recoverStuckOperationsMock(...args),
    runDueSchedules: (...args: unknown[]) => runDueSchedulesMock(...args),
  },
}));

vi.mock("@/lib/bi/automations", () => ({
  runBiAutomations: (...args: unknown[]) => runBiAutomationsMock(...args),
}));

const healthRoute = await import("@/app/api/ai/health/route");
const cronRoute = await import("@/app/api/cron/autonomous/route");

const validSession = {
  sessionId: "sess_1",
  user: { id: "user_1", status: "ATIVO" },
  membership: {
    companyId: "company_1",
    role: "PROPRIETARIO",
    moduleAccess: ["AGENDA", "IA"],
    company: {
      id: "company_1",
      modules: [
        { key: "AGENDA", enabled: true },
        { key: "IA", enabled: true },
      ],
    },
  },
  subscription: {
    status: "ATIVA",
    currentPeriodEnd: new Date(Date.now() + 10 * 86_400_000),
  },
};

const sampleReport = {
  generatedAt: "2026-12-17T10:00:00.000Z",
  companyId: "company_1",
  periodDays: 30,
  status: "OPERACIONAL",
  components: {},
  metrics: {},
  resilience: {},
  alerts: [],
} as unknown as AiHealthReport;

beforeEach(() => {
  vi.clearAllMocks();
  getSessionMock.mockResolvedValue(validSession);
  getAiHealthReportMock.mockResolvedValue(sampleReport);
  emitAiHealthAlertsMock.mockResolvedValue({ emitted: 0, deduplicated: 0 });
  emitAiHealthAlertsForAllCompaniesMock.mockResolvedValue({
    companies: 2,
    emitted: 1,
    deduplicated: 1,
    failed: 0,
  });
  expireOverdueApprovalsMock.mockResolvedValue({ expired: 2 });
  recoverStuckOperationsMock.mockResolvedValue({
    requeuedSteps: 1,
    failedSteps: 0,
    resumedTasks: 1,
    skippedTasks: 0,
  });
  runDueSchedulesMock.mockResolvedValue({
    processed: 3,
    succeeded: 2,
    failed: 1,
    skipped: 0,
  });
  runBiAutomationsMock.mockResolvedValue({ evaluated: 2, triggered: 1, skipped: 1 });
});

describe("Etapa 4 — GET /api/ai/health", () => {
  it("recusa sessão ausente com 401", async () => {
    getSessionMock.mockResolvedValueOnce(null);
    const res = await healthRoute.GET(new Request("http://localhost/api/ai/health"));
    expect(res.status).toBe(401);
    expect(getAiHealthReportMock).not.toHaveBeenCalled();
  });

  it("bloqueia funcionário com 403 e nunca chama o relatório", async () => {
    getSessionMock.mockResolvedValueOnce({
      ...validSession,
      membership: { ...validSession.membership, role: "FUNCIONARIO" },
    });
    const res = await healthRoute.GET(new Request("http://localhost/api/ai/health"));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("FORBIDDEN");
    expect(getAiHealthReportMock).not.toHaveBeenCalled();
    expect(emitAiHealthAlertsMock).not.toHaveBeenCalled();
    expect(emitAiHealthAlertsForAllCompaniesMock).not.toHaveBeenCalled();
  });

  it("retorna relatório de saúde no-store para gestor, respeitando days (1–90), sem efeitos colaterais", async () => {
    const res = await healthRoute.GET(
      new Request("http://localhost/api/ai/health?days=500"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as {
      ok: boolean;
      health: AiHealthReport;
      alerts?: unknown;
    };
    expect(body.ok).toBe(true);
    expect(body.health.companyId).toBe("company_1");
    // GET é somente leitura: não retorna resultado de emissão nem emite alertas.
    expect(body.alerts).toBeUndefined();
    expect(emitAiHealthAlertsMock).not.toHaveBeenCalled();
    expect(emitAiHealthAlertsForAllCompaniesMock).not.toHaveBeenCalled();

    expect(getAiHealthReportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        periodDays: 90,
        ctx: expect.objectContaining({ companyId: "company_1", role: "PROPRIETARIO" }),
      }),
    );
  });

  it("permite administrador e aplica período padrão de 30 dias", async () => {
    getSessionMock.mockResolvedValueOnce({
      ...validSession,
      membership: { ...validSession.membership, role: "ADMINISTRADOR" },
    });
    const res = await healthRoute.GET(new Request("http://localhost/api/ai/health"));
    expect(res.status).toBe(200);
    expect(getAiHealthReportMock).toHaveBeenCalledWith(
      expect.objectContaining({ periodDays: 30 }),
    );
  });
});

describe("Etapa 4 — cron autônomo com expiração e recuperação", () => {
  function cronRequest(headers: Record<string, string> = {}) {
    return new Request("http://localhost/api/cron/autonomous", { headers }) as unknown as NextRequest;
  }

  it("recusa sem segredo ou com segredo errado (401)", async () => {
    const noSecret = await cronRoute.GET(cronRequest());
    expect(noSecret.status).toBe(401);
    expect(expireOverdueApprovalsMock).not.toHaveBeenCalled();

    const wrong = await cronRoute.GET(cronRequest({ authorization: "Bearer errado" }));
    expect(wrong.status).toBe(401);

    const wrongDirect = await cronRoute.GET(cronRequest({ "x-cron-secret": "outro" }));
    expect(wrongDirect.status).toBe(401);
    expect(runDueSchedulesMock).not.toHaveBeenCalled();
  });

  it("executa expiração, recuperação, agendamentos e alertas de saúde em ordem, com Bearer em tempo constante", async () => {
    const res = await cronRoute.GET(
      cronRequest({ authorization: "Bearer cron_secret_for_tests_1234567890" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as {
      ok: boolean;
      processed: number;
      approvalsExpired: number;
      recovery: { requeuedSteps: number; resumedTasks: number };
      aiHealthAlerts: {
        companies: number;
        emitted: number;
        deduplicated: number;
        failed: number;
      };
      biAutomations: { evaluated: number; triggered: number; skipped: number };
    };
    expect(body.ok).toBe(true);
    expect(body.processed).toBe(3);
    expect(body.approvalsExpired).toBe(2);
    expect(body.recovery).toMatchObject({ requeuedSteps: 1, resumedTasks: 1 });
    expect(body.aiHealthAlerts).toEqual({ companies: 2, emitted: 1, deduplicated: 1, failed: 0 });
    expect(body.biAutomations).toEqual({ evaluated: 2, triggered: 1, skipped: 1 });

    expect(expireOverdueApprovalsMock).toHaveBeenCalledTimes(1);
    expect(recoverStuckOperationsMock).toHaveBeenCalledTimes(1);
    expect(runDueSchedulesMock).toHaveBeenCalledTimes(1);
    expect(emitAiHealthAlertsForAllCompaniesMock).toHaveBeenCalledTimes(1);
    expect(runBiAutomationsMock).toHaveBeenCalledTimes(1);

    const expireOrder = expireOverdueApprovalsMock.mock.invocationCallOrder[0];
    const recoverOrder = recoverStuckOperationsMock.mock.invocationCallOrder[0];
    const schedulesOrder = runDueSchedulesMock.mock.invocationCallOrder[0];
    const biOrder = runBiAutomationsMock.mock.invocationCallOrder[0];
    const healthOrder = emitAiHealthAlertsForAllCompaniesMock.mock.invocationCallOrder[0];
    expect(expireOrder).toBeLessThan(recoverOrder);
    expect(recoverOrder).toBeLessThan(schedulesOrder);
    expect(schedulesOrder).toBeLessThan(biOrder);
    expect(schedulesOrder).toBeLessThan(healthOrder);
  });

  it("falha na emissão de alertas não derruba o cron nem vaza detalhes", async () => {
    emitAiHealthAlertsForAllCompaniesMock.mockRejectedValueOnce(
      new Error("falha com segredo gsk_super_secret_key_1234567890"),
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await cronRoute.GET(
      cronRequest({ authorization: "Bearer cron_secret_for_tests_1234567890" }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("gsk_super_secret_key_1234567890");
    const parsed = JSON.parse(text) as {
      ok: boolean;
      aiHealthAlerts: { failed: number; emitted: number };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.aiHealthAlerts).toEqual({ companies: 0, emitted: 0, deduplicated: 0, failed: 1 });
    errorSpy.mockRestore();
  });

  it("aceita x-cron-secret e retorna 500 controlado sem vazar detalhes do erro", async () => {
    recoverStuckOperationsMock.mockRejectedValueOnce(
      new Error("falha com segredo gsk_super_secret_key_1234567890"),
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await cronRoute.GET(
      cronRequest({ "x-cron-secret": "cron_secret_for_tests_1234567890" }),
    );
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("gsk_super_secret_key_1234567890");
    expect(JSON.parse(text)).toEqual({ ok: false, reason: "erro_execucao" });
    expect(runDueSchedulesMock).not.toHaveBeenCalled();
    expect(runBiAutomationsMock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
