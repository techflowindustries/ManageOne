import { beforeEach, describe, expect, it, vi } from "vitest";

const getSessionMock = vi.fn();
const processMock = vi.fn();
const listConversationsMock = vi.fn();
const createConversationMock = vi.fn();
const getConversationByIdMock = vi.fn();
const archiveConversationMock = vi.fn();
const getAiUsageMock = vi.fn();
const getCompanyAiMetricsMock = vi.fn();

const dbMocks = vi.hoisted(() => ({
  aiAgentConfig: { upsert: vi.fn() },
  auditLog: { create: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ db: dbMocks }));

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
  getAiUsage: (...args: unknown[]) => getAiUsageMock(...args),
}));

vi.mock("@/lib/ai/core", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/core")>("@/lib/ai/core");
  return {
    ...actual,
    intelligenceCore: {
      process: (...args: unknown[]) => processMock(...args),
    },
    listConversations: (...args: unknown[]) => listConversationsMock(...args),
    createConversation: (...args: unknown[]) => createConversationMock(...args),
    getConversationById: (...args: unknown[]) => getConversationByIdMock(...args),
    archiveConversation: (...args: unknown[]) => archiveConversationMock(...args),
    getCompanyAiMetrics: (...args: unknown[]) => getCompanyAiMetricsMock(...args),
  };
});

vi.mock("@/lib/ai/agents", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/agents")>("@/lib/ai/agents");
  return {
    ...actual,
    loadCompanyAgentOverrides: vi.fn(async () => []),
    getCompanyAgentMetrics: vi.fn(async () => ({
      periodDays: 30,
      totalExecutions: 3,
      multiAgentExecutions: 1,
      successRate: 100,
      averageDurationMs: 320,
      totalTokens: 900,
      byAgent: [],
      topTools: [],
    })),
  };
});

const chatRoute = await import("@/app/api/ai/chat/route");
const conversationsRoute = await import("@/app/api/ai/conversations/route");
const conversationByIdRoute = await import("@/app/api/ai/conversations/[id]/route");
const statusRoute = await import("@/app/api/ai/status/route");
const agentsRoute = await import("@/app/api/ai/agents/route");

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

beforeEach(() => {
  vi.clearAllMocks();
  dbMocks.aiAgentConfig.upsert.mockResolvedValue({ id: "agent_cfg_1" });
  dbMocks.auditLog.create.mockResolvedValue({ id: "audit_1" });
  getSessionMock.mockResolvedValue(validSession);
  getAiUsageMock.mockResolvedValue({ limit: 100, used: 5, remaining: 95, canSend: true, blockedReason: null, period: "2026-12" });
  getCompanyAiMetricsMock.mockResolvedValue({
    periodDays: 30,
    totalRequests: 5,
    successCount: 5,
    errorCount: 0,
    blockedCount: 0,
    rateLimitedCount: 0,
    timeoutCount: 0,
    errorRate: 0,
    averageDurationMs: 410,
    totalInputTokens: 1000,
    totalOutputTokens: 200,
    totalTokens: 1200,
    usageByUser: [],
    usageByModel: [],
  });
});

describe("endpoints autenticados /api/ai/*", () => {
  it("recusa requisições não autenticadas com 401", async () => {
    getSessionMock.mockResolvedValueOnce(null);

    const res = await chatRoute.POST(
      new Request("http://localhost/api/ai/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Como está meu estoque?" }),
      }),
    );

    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("UNAUTHENTICATED");
  });

  it("recusa funcionário sem acesso ao módulo IA com 403", async () => {
    getSessionMock.mockResolvedValueOnce({
      ...validSession,
      membership: {
        ...validSession.membership,
        role: "FUNCIONARIO",
        moduleAccess: ["AGENDA"],
      },
    });

    const res = await chatRoute.POST(
      new Request("http://localhost/api/ai/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Resumo" }),
      }),
    );

    expect(res.status).toBe(403);
  });

  it("rejeita campos extras (como companyId forjado) no POST /api/ai/chat", async () => {
    const res = await chatRoute.POST(
      new Request("http://localhost/api/ai/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Resumo", companyId: "outra_empresa" }),
      }),
    );

    expect(res.status).toBe(400);
    expect(processMock).not.toHaveBeenCalled();
  });

  it("encaminha mensagem autenticada ao orquestrador e retorna resposta padronizada", async () => {
    processMock.mockResolvedValueOnce({
      ok: true,
      answer: "Tudo em ordem na sua operação.",
      conversationId: "conv_1",
      meta: {
        requestId: "req_1",
        conversationId: "conv_1",
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        agentDomain: "geral",
        durationMs: 250,
        usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
      },
    });

    const res = await chatRoute.POST(
      new Request("http://localhost/api/ai/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Como está minha operação hoje?" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { ok: boolean; answer: string; conversationId: string };
    expect(body.ok).toBe(true);
    expect(body.conversationId).toBe("conv_1");
  });

  it("lista, cria, recupera e arquiva conversas respeitando isolamento de empresa e usuário", async () => {
    listConversationsMock.mockResolvedValueOnce([{ id: "conv_1", title: "Estoque" }]);
    const listRes = await conversationsRoute.GET(new Request("http://localhost/api/ai/conversations"));
    expect(listRes.status).toBe(200);
    expect(listConversationsMock).toHaveBeenCalledWith(
      { companyId: "company_1", userId: "user_1" },
      20,
    );

    createConversationMock.mockResolvedValueOnce({ id: "conv_2", title: "Agenda" });
    const createRes = await conversationsRoute.POST(
      new Request("http://localhost/api/ai/conversations", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "18" },
        body: JSON.stringify({ title: "Agenda" }),
      }),
    );
    expect(createRes.status).toBe(201);

    getConversationByIdMock.mockResolvedValueOnce(null);
    const foreignRes = await conversationByIdRoute.GET(
      new Request("http://localhost/api/ai/conversations/conv_alheia"),
      { params: Promise.resolve({ id: "conv_alheia" }) },
    );
    expect(foreignRes.status).toBe(404);

    archiveConversationMock.mockResolvedValueOnce(true);
    const deleteRes = await conversationByIdRoute.DELETE(
      new Request("http://localhost/api/ai/conversations/conv_1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "conv_1" }) },
    );
    expect(deleteRes.status).toBe(200);
  });

  it("GET /api/ai/status retorna métricas e domínios planejados sem nunca expor chaves de API", async () => {
    const res = await statusRoute.GET();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/gsk_|apiKey|AI_API_KEY|GROQ_API_KEY/);
    const json = JSON.parse(text) as {
      ok: boolean;
      core: { name: string; stage: number };
      agents: { planned: unknown[] };
      metrics: { totalRequests: number };
    };
    expect(json.ok).toBe(true);
    expect(json.core.name).toBe("Manage One Intelligence Core");
    expect(json.core.stage).toBe(2);
    expect(json.agents.planned).toHaveLength(12);
    expect(json.metrics.totalRequests).toBe(5);
  });

  it("GET /api/ai/agents lista os 12 agentes especializados e PATCH bloqueia funcionários", async () => {
    const getRes = await agentsRoute.GET();
    expect(getRes.status).toBe(200);
    const body = (await getRes.json()) as {
      ok: boolean;
      stage: number;
      totalAgents: number;
      agents: Array<{ agentId: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.stage).toBe(2);
    expect(body.totalAgents).toBe(12);
    expect(body.agents).toHaveLength(12);

    getSessionMock.mockResolvedValueOnce({
      ...validSession,
      membership: { ...validSession.membership, role: "FUNCIONARIO" },
    });
    const patchRes = await agentsRoute.PATCH(
      new Request("http://localhost/api/ai/agents", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "marketing", enabled: false }),
      }),
    );
    expect(patchRes.status).toBe(403);
  });

  it("PATCH /api/ai/agents aceita gestor com o schema compartilhado e recusa corpo inválido", async () => {
    const okRes = await agentsRoute.PATCH(
      new Request("http://localhost/api/ai/agents", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId: "marketing",
          enabled: false,
          maxTokens: 800,
          temperature: 0.3,
          contextLimit: 6,
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("no-store");
    const okBody = (await okRes.json()) as { ok: boolean; agent: { agentId: string } | null };
    expect(okBody.ok).toBe(true);
    expect(okBody.agent?.agentId).toBe("marketing");

    // A escrita carrega o companyId da sessão e nunca aceita companyId do corpo.
    expect(dbMocks.aiAgentConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_agentId: { companyId: "company_1", agentId: "marketing" } },
        create: expect.objectContaining({
          companyId: "company_1",
          agentId: "marketing",
          enabled: false,
          maxTokens: 800,
          temperature: 0.3,
          contextLimit: 6,
        }),
      }),
    );

    // Auditoria: ação, empresa e metadados não sensíveis.
    const auditCall = dbMocks.auditLog.create.mock.calls[0][0] as {
      data: { companyId: string; action: string; metadata: Record<string, unknown> };
    };
    expect(auditCall.data.companyId).toBe("company_1");
    expect(auditCall.data.action).toBe("ai.agent_config_updated");
    expect(auditCall.data.metadata).toEqual({ agentId: "marketing", enabled: false });

    // Corpo sem campos obrigatórios, com campo extra ou limite fora do contrato: 400.
    for (const body of [
      { agentId: "marketing" },
      { agentId: "desconhecido", enabled: true },
      { agentId: "marketing", enabled: true, maxTokens: 50 },
      { agentId: "marketing", enabled: true, temperature: 2 },
      { agentId: "marketing", enabled: true, contextLimit: 1 },
      { agentId: "marketing", enabled: true, companyId: "company_2" },
    ]) {
      const badRes = await agentsRoute.PATCH(
        new Request("http://localhost/api/ai/agents", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      expect(badRes.status).toBe(400);
      const badBody = (await badRes.json()) as { ok: boolean; code: string };
      expect(badBody.ok).toBe(false);
      expect(badBody.code).toBe("INVALID_INPUT");
    }

    // Nenhuma escrita adicional aconteceu com os corpos inválidos.
    expect(dbMocks.aiAgentConfig.upsert).toHaveBeenCalledTimes(1);
    expect(dbMocks.auditLog.create).toHaveBeenCalledTimes(1);
  });
});
