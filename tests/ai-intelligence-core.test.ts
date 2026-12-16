import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  getAiPublicConfig,
  GROQ_DEFAULT_BASE_URL,
  GROQ_DEFAULT_MODEL,
  resolveAiRuntimeConfig,
} from "@/lib/ai/core/config";
import { GroqProviderAdapter } from "@/lib/ai/core/provider";
import { AgentRegistry } from "@/lib/ai/core/agent-registry";
import { IntelligenceToolRegistry } from "@/lib/ai/core/tool-registry";
import { trimContextMessages } from "@/lib/ai/core/memory";
import {
  assertConversationOwnership,
  buildAiPermissionProfile,
  validateTenantContext,
  validateUserMessage,
} from "@/lib/ai/core/permissions";
import { PLANNED_AGENT_DOMAINS } from "@/lib/ai/core/types";
import type { AiTenantContext } from "@/lib/ai/registry";

const ownerCtx: AiTenantContext = {
  companyId: "company_a",
  userId: "user_1",
  role: "PROPRIETARIO",
  moduleAccess: ["AGENDA", "IA"],
  enabledModules: [
    { key: "AGENDA", enabled: true },
    { key: "ESTOQUE", enabled: true },
    { key: "IA", enabled: true },
  ],
};

const employeeWithoutIaCtx: AiTenantContext = {
  companyId: "company_a",
  userId: "user_2",
  role: "FUNCIONARIO",
  moduleAccess: ["AGENDA"],
  enabledModules: [
    { key: "AGENDA", enabled: true },
    { key: "IA", enabled: true },
  ],
};

describe("configuração do Manage One Intelligence Core", () => {
  it("preserva AI_* existentes e nunca expõe apiKey na configuração pública", () => {
    const env = {
      AI_API_KEY: "gsk_super_secret_test_value_123456789",
      AI_BASE_URL: "https://api.groq.com/openai/v1/",
      AI_MODEL: "llama-3.3-70b-versatile",
      AI_TIMEOUT_MS: "25000",
      AI_MAX_TOKENS: "900",
      AI_TEMPERATURE: "0.3",
      AI_CONTEXT_LIMIT: "10",
      AI_RATE_LIMIT: "15",
    } as unknown as NodeJS.ProcessEnv;

    const runtime = resolveAiRuntimeConfig(env);
    expect(runtime.configured).toBe(true);
    expect(runtime.provider).toBe("groq");
    expect(runtime.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(runtime.model).toBe("llama-3.3-70b-versatile");
    expect(runtime.timeoutMs).toBe(25_000);
    expect(runtime.maxTokens).toBe(900);
    expect(runtime.temperature).toBe(0.3);
    expect(runtime.contextLimit).toBe(10);
    expect(runtime.rateLimitUserPerWindow).toBe(15);

    const pub = getAiPublicConfig(env);
    expect("apiKey" in pub).toBe(false);
    expect(JSON.stringify(pub)).not.toContain("gsk_super_secret");
  });

  it("suporta GROQ_API_KEY como fallback com defaults oficiais do Groq", () => {
    const env = {
      GROQ_API_KEY: "gsk_groq_fallback_123456789",
      GROQ_TIMEOUT_MS: "18000",
    } as unknown as NodeJS.ProcessEnv;

    const runtime = resolveAiRuntimeConfig(env);
    expect(runtime.configured).toBe(true);
    expect(runtime.provider).toBe("groq");
    expect(runtime.baseUrl).toBe(GROQ_DEFAULT_BASE_URL);
    expect(runtime.model).toBe(GROQ_DEFAULT_MODEL);
    expect(runtime.timeoutMs).toBe(18_000);
  });
});

describe("GroqProviderAdapter", () => {
  const baseConfig = resolveAiRuntimeConfig({
    AI_API_KEY: "gsk_test_key_never_leak_987654",
    AI_BASE_URL: "https://api.groq.com/openai/v1",
    AI_MODEL: "llama-3.3-70b-versatile",
    AI_TIMEOUT_MS: "10000",
  } as unknown as NodeJS.ProcessEnv);

  it("envia requisição ao Groq e retorna resposta padronizada com tokens", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Você tem 3 agendamentos hoje." }, finish_reason: "stop" }],
          usage: { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const adapter = new GroqProviderAdapter(baseConfig, fetchMock);
    const result = await adapter.complete({
      messages: [{ role: "user", content: "Quantos agendamentos tenho hoje?" }],
      temperature: 0.1,
      maxTokens: 300,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.provider).toBe("groq");
    expect(result.model).toBe("llama-3.3-70b-versatile");
    expect(result.content).toBe("Você tem 3 agendamentos hoje.");
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 24, totalTokens: 144 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer gsk_test_key_never_leak_987654",
    );
  });

  it("trata rate limit (429) do provedor preservando retry-after", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("rate limited", { status: 429, headers: { "retry-after": "12" } }),
    );

    const adapter = new GroqProviderAdapter(baseConfig, fetchMock);
    const result = await adapter.complete({
      messages: [{ role: "user", content: "Resumo" }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PROVIDER_RATE_LIMITED");
    expect(result.retryAfterSeconds).toBe(12);
    expect(result.message).not.toContain("gsk_");
  });

  it("trata indisponibilidade (503) do provedor", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }));
    const adapter = new GroqProviderAdapter(baseConfig, fetchMock);
    const result = await adapter.complete({
      messages: [{ role: "user", content: "Resumo" }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PROVIDER_UNAVAILABLE");
    expect(result.statusCode).toBe(503);
  });

  it("trata timeout do provedor", async () => {
    const timeoutError = new Error("The operation was aborted due to timeout");
    timeoutError.name = "TimeoutError";
    const fetchMock = vi.fn().mockRejectedValue(timeoutError);

    const adapter = new GroqProviderAdapter(baseConfig, fetchMock);
    const result = await adapter.complete({
      messages: [{ role: "user", content: "Resumo" }],
      timeoutMs: 5000,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PROVIDER_TIMEOUT");
  });

  it("trata resposta vazia do provedor", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }), { status: 200 }),
    );

    const adapter = new GroqProviderAdapter(baseConfig, fetchMock);
    const result = await adapter.complete({
      messages: [{ role: "user", content: "Resumo" }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("EMPTY_RESPONSE");
  });
});

describe("AgentRegistry (pontos de extensão sem simulação na Etapa 1)", () => {
  it("lista os 12 domínios planejados como planned e mantém execução em geral", () => {
    const registry = new AgentRegistry();
    const planned = registry.listPlannedDomains();

    expect(planned).toHaveLength(PLANNED_AGENT_DOMAINS.length);
    expect(planned.every((a) => a.status === "planned")).toBe(true);
    expect(registry.listRegistered()).toHaveLength(0);
    expect(registry.resolveExecutionDomain("financeiro")).toBe("geral");
    expect(registry.resolveExecutionDomain("comercial")).toBe("geral");
  });
});

describe("IntelligenceToolRegistry (infraestrutura de ferramentas da Etapa 1)", () => {
  it("bloqueia registro de ferramentas com nomes proibidos (SQL/exec/shell)", () => {
    const registry = new IntelligenceToolRegistry({ allowDataMutations: false });
    expect(() =>
      registry.register({
        id: "executar_sql",
        name: "SQL",
        description: "Proibido",
        parametersSchema: z.strictObject({}),
        requiredPermissions: { roles: ["PROPRIETARIO"], module: null },
        riskLevel: "critical",
        requiresApproval: true,
        mutatesData: false,
        enabled: true,
        execute: async () => ({}),
      }),
    ).toThrow();
  });

  it("bloqueia execução de ferramentas de mutação na Etapa 1", async () => {
    const registry = new IntelligenceToolRegistry({ allowDataMutations: false });
    const execSpy = vi.fn();

    registry.register({
      id: "criar_tarefa_interna",
      name: "Criar tarefa",
      description: "Teste de mutação",
      parametersSchema: z.strictObject({ titulo: z.string().min(2) }),
      requiredPermissions: { roles: ["PROPRIETARIO"], module: null },
      riskLevel: "medium",
      requiresApproval: true,
      mutatesData: true,
      enabled: true,
      execute: execSpy,
    });

    const outcome = await registry.execute(
      ownerCtx,
      "criar_tarefa_interna",
      { titulo: "Teste" },
      { approved: true },
    );

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("mutation_disabled_stage1");
    expect(execSpy).not.toHaveBeenCalled();
  });

  it("valida parâmetros, permissões de perfil/módulo e executa ferramenta somente leitura", async () => {
    const registry = new IntelligenceToolRegistry({ allowDataMutations: false });

    registry.register({
      id: "ler_indicadores_agenda",
      name: "Indicadores de agenda",
      description: "Consulta somente leitura",
      parametersSchema: z.strictObject({ dias: z.number().int().min(1).max(30) }),
      requiredPermissions: { roles: ["PROPRIETARIO", "ADMINISTRADOR"], module: "AGENDA" },
      riskLevel: "low",
      requiresApproval: false,
      mutatesData: false,
      enabled: true,
      execute: async (ctx, input) => ({ companyId: ctx.companyId, dias: input.dias }),
    });

    const deniedRole = await registry.execute(employeeWithoutIaCtx, "ler_indicadores_agenda", { dias: 7 });
    expect(deniedRole.ok).toBe(false);
    if (!deniedRole.ok) expect(deniedRole.reason).toBe("role_denied");

    const invalidInput = await registry.execute(ownerCtx, "ler_indicadores_agenda", { dias: 999 });
    expect(invalidInput.ok).toBe(false);
    if (!invalidInput.ok) expect(invalidInput.reason).toBe("invalid_parameters");

    const ok = await registry.execute(ownerCtx, "ler_indicadores_agenda", { dias: 7 });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.data).toEqual({ companyId: "company_a", dias: 7 });
  });
});

describe("memória, janela de contexto e permissões", () => {
  it("limita o histórico por quantidade de mensagens e orçamento de caracteres", () => {
    const history = Array.from({ length: 12 }, (_, idx) => ({
      role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Mensagem ${idx + 1} - ${"a".repeat(200)}`,
    }));

    const trimmed = trimContextMessages(history, { maxMessages: 4, maxChars: 500 });
    expect(trimmed.length).toBeLessThanOrEqual(4);
    expect(trimmed.reduce((acc, m) => acc + m.content.length, 0)).toBeLessThanOrEqual(500);
    // Mantém sempre a mensagem mais recente.
    expect(trimmed[trimmed.length - 1]?.content).toContain("Mensagem 12");
  });

  it("valida entrada, permissões e isolamento de propriedade de conversa", () => {
    expect(validateUserMessage("a").ok).toBe(false);
    expect(validateUserMessage("a".repeat(2001)).ok).toBe(false);
    expect(validateUserMessage("Como está o estoque?").ok).toBe(true);

    expect(validateTenantContext(ownerCtx).ok).toBe(true);
    expect(validateTenantContext(employeeWithoutIaCtx).ok).toBe(false);

    const profile = buildAiPermissionProfile(ownerCtx);
    expect(profile.canUseAi).toBe(true);
    expect(profile.canExecuteWriteTools).toBe(false);

    expect(
      assertConversationOwnership(
        { companyId: "company_a", userId: "user_1" },
        { companyId: "company_a", userId: "user_1" },
      ),
    ).toBe(true);
    expect(
      assertConversationOwnership(
        { companyId: "company_a", userId: "user_1" },
        { companyId: "company_b", userId: "user_1" },
      ),
    ).toBe(false);
    expect(
      assertConversationOwnership(
        { companyId: "company_a", userId: "user_1" },
        { companyId: "company_a", userId: "user_2" },
      ),
    ).toBe(false);
  });

  it("migration da Etapa 1 mantém FKs compostas de isolamento multiempresa", () => {
    const sql = readFileSync(
      path.join(process.cwd(), "prisma", "migrations", "20261216120000_manage_one_intelligence_core", "migration.sql"),
      "utf8",
    ).replace(/\s+/g, " ");

    expect(sql).toContain('CREATE TABLE "AiSettings"');
    expect(sql).toContain('CREATE TABLE "AiUsageLog"');
    expect(sql).toContain('CREATE TABLE "AiPermissionSetting"');
    expect(sql).toContain(
      'ADD CONSTRAINT "AiUsageLog_companyId_userId_membership_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "Membership"("companyId", "userId")',
    );
  });
});
