import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionState } from "@/lib/action-state";

/**
 * Etapa 9 — actions de governança de IA (/configuracoes/ia).
 *
 * Sessão = Empresa A. Guardas, banco e auditoria são simulados: toda escrita
 * precisa usar o companyId da sessão (nunca o do formulário), validar os
 * booleanos explicitamente e registrar auditoria sem conteúdo sensível.
 */

const mocks = vi.hoisted(() => ({
  db: {
    aiSettings: { upsert: vi.fn() },
    aiPermissionSetting: { upsert: vi.fn() },
    aiAgentConfig: { upsert: vi.fn() },
  },
  requireManager: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/auth/guards", () => ({
  requireManager: (...args: unknown[]) => mocks.requireManager(...args),
}));
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => mocks.audit(...args) }));
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mocks.revalidatePath(...args),
}));

import {
  updateAiAgentAction,
  updateAiAvailabilityAction,
  updateAiRolePermissionAction,
} from "@/app/(app)/configuracoes/ia/actions";

const COMPANY_A = "company_a";
const USER_A = "user_a";
const INITIAL: ActionState = {};

function session(role = "PROPRIETARIO") {
  return {
    sessionId: "sess_1",
    user: { id: USER_A, name: "Usuário", email: "u@example.test" },
    membership: {
      companyId: COMPANY_A,
      userId: USER_A,
      role,
      company: { id: COMPANY_A },
    },
    subscription: null,
  };
}

function formData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) fd.set(key, value);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireManager.mockResolvedValue(session());
  mocks.db.aiSettings.upsert.mockResolvedValue({ id: "ai_settings_1" });
  mocks.db.aiPermissionSetting.upsert.mockResolvedValue({ id: "ai_perm_1" });
  mocks.db.aiAgentConfig.upsert.mockResolvedValue({ id: "ai_agent_cfg_1" });
});

describe("governança de IA — guarda de gestor", () => {
  it("bloqueia todas as actions para quem não é gestor", async () => {
    mocks.requireManager.mockRejectedValue(new Error("FORBIDDEN"));

    await expect(
      updateAiAvailabilityAction(INITIAL, formData({ enabled: "true" })),
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      updateAiRolePermissionAction(INITIAL, formData({ role: "FUNCIONARIO", canUseAi: "false" })),
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      updateAiAgentAction(INITIAL, formData({ agentId: "marketing", enabled: "false" })),
    ).rejects.toThrow("FORBIDDEN");

    expect(mocks.db.aiSettings.upsert).not.toHaveBeenCalled();
    expect(mocks.db.aiPermissionSetting.upsert).not.toHaveBeenCalled();
    expect(mocks.db.aiAgentConfig.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("disponibilidade da IA na empresa", () => {
  it("recusa booleano ausente ou fora dos valores aceitos sem gravar", async () => {
    const missing = await updateAiAvailabilityAction(INITIAL, formData({}));
    expect(missing.error).toBeTruthy();
    expect(missing.fieldErrors?.enabled).toBeTruthy();

    const invalid = await updateAiAvailabilityAction(INITIAL, formData({ enabled: "talvez" }));
    expect(invalid.error).toBeTruthy();
    expect(invalid.fieldErrors?.enabled).toBeTruthy();

    expect(mocks.db.aiSettings.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("usa o companyId da sessão e ignora companyId enviado pelo formulário", async () => {
    const state = await updateAiAvailabilityAction(
      INITIAL,
      formData({ enabled: "false", companyId: "company_b" }),
    );

    expect(state.success).toBeTruthy();
    expect(mocks.db.aiSettings.upsert).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A },
      create: { companyId: COMPANY_A, enabled: false },
      update: { enabled: false },
      select: { id: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: USER_A,
      action: "ai.settings_updated",
      entity: "AiSettings",
      entityId: "ai_settings_1",
      metadata: { enabled: false },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/configuracoes/ia");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/ia");
  });

  it("aceita booleanos explícitos true/on/1 e false/off/0", async () => {
    const truthy = await updateAiAvailabilityAction(INITIAL, formData({ enabled: "1" }));
    expect(truthy.success).toMatch(/habilitado/i);
    expect(mocks.db.aiSettings.upsert.mock.calls[0][0].update).toEqual({ enabled: true });

    const falsy = await updateAiAvailabilityAction(INITIAL, formData({ enabled: "off" }));
    expect(falsy.success).toMatch(/desativado/i);
    expect(mocks.db.aiSettings.upsert.mock.calls[1][0].update).toEqual({ enabled: false });
  });
});

describe("permissões de IA por perfil", () => {
  it("recusa perfil desconhecido e booleano inválido", async () => {
    const badRole = await updateAiRolePermissionAction(
      INITIAL,
      formData({ role: "SUPER_ADMIN", canUseAi: "true" }),
    );
    expect(badRole.fieldErrors?.role).toBeTruthy();

    const badBool = await updateAiRolePermissionAction(
      INITIAL,
      formData({ role: "FUNCIONARIO", canUseAi: "sim" }),
    );
    expect(badBool.fieldErrors?.canUseAi).toBeTruthy();

    expect(mocks.db.aiPermissionSetting.upsert).not.toHaveBeenCalled();
  });

  it("faz upsert por companyId + role da sessão e registra auditoria", async () => {
    const state = await updateAiRolePermissionAction(
      INITIAL,
      formData({ role: "FUNCIONARIO", canUseAi: "false", companyId: "company_b" }),
    );

    expect(state.success).toBeTruthy();
    expect(mocks.db.aiPermissionSetting.upsert).toHaveBeenCalledWith({
      where: { companyId_role: { companyId: COMPANY_A, role: "FUNCIONARIO" } },
      create: { companyId: COMPANY_A, role: "FUNCIONARIO", canUseAi: false },
      update: { canUseAi: false },
      select: { id: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: USER_A,
      action: "ai.permission_updated",
      entity: "AiPermissionSetting",
      entityId: "ai_perm_1",
      metadata: { role: "FUNCIONARIO", canUseAi: false },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/configuracoes/ia");
  });

  it("aceita os três perfis oficiais da empresa", async () => {
    for (const role of ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"]) {
      const state = await updateAiRolePermissionAction(
        INITIAL,
        formData({ role, canUseAi: "true" }),
      );
      expect(state.success).toBeTruthy();
    }
    expect(mocks.db.aiPermissionSetting.upsert).toHaveBeenCalledTimes(3);
  });
});

describe("configuração de agentes especializados", () => {
  it("recusa agente desconhecido, enabled ausente e limites fora do contrato", async () => {
    expect(
      (await updateAiAgentAction(INITIAL, formData({ agentId: "hacker", enabled: "true" })))
        .fieldErrors?.agentId,
    ).toBeTruthy();

    expect(
      (await updateAiAgentAction(INITIAL, formData({ agentId: "marketing" }))).fieldErrors?.enabled,
    ).toBeTruthy();

    const badTokens = await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "marketing", enabled: "true", maxTokens: "100" }),
    );
    expect(badTokens.fieldErrors?.maxTokens).toBeTruthy();

    const nonInteger = await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "marketing", enabled: "true", maxTokens: "150.5" }),
    );
    expect(nonInteger.fieldErrors?.maxTokens).toBeTruthy();

    const badTemp = await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "marketing", enabled: "true", temperature: "1.5" }),
    );
    expect(badTemp.fieldErrors?.temperature).toBeTruthy();

    const badContext = await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "marketing", enabled: "true", contextLimit: "1" }),
    );
    expect(badContext.fieldErrors?.contextLimit).toBeTruthy();

    const nonNumeric = await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "marketing", enabled: "true", temperature: "abc" }),
    );
    expect(nonNumeric.fieldErrors?.temperature).toBeTruthy();

    expect(mocks.db.aiAgentConfig.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("salva somente enabled quando os campos opcionais são omitidos", async () => {
    const state = await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "financeiro", enabled: "false", companyId: "company_b" }),
    );

    expect(state.success).toBeTruthy();
    expect(mocks.db.aiAgentConfig.upsert).toHaveBeenCalledWith({
      where: { companyId_agentId: { companyId: COMPANY_A, agentId: "financeiro" } },
      create: {
        companyId: COMPANY_A,
        agentId: "financeiro",
        enabled: false,
        maxTokens: null,
        temperature: null,
        contextLimit: null,
      },
      update: { enabled: false },
      select: { id: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: USER_A,
      action: "ai.agent_config_updated",
      entity: "AiAgentConfig",
      entityId: "ai_agent_cfg_1",
      metadata: { agentId: "financeiro", enabled: false },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/configuracoes/ia");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/ia");
  });

  it("salva limites válidos e converte campo vazio em null (volta ao padrão)", async () => {
    const state = await updateAiAgentAction(
      INITIAL,
      formData({
        agentId: "vendas",
        enabled: "true",
        maxTokens: "600",
        temperature: "0.4",
        contextLimit: "",
      }),
    );

    expect(state.success).toBeTruthy();
    expect(mocks.db.aiAgentConfig.upsert).toHaveBeenCalledWith({
      where: { companyId_agentId: { companyId: COMPANY_A, agentId: "vendas" } },
      create: {
        companyId: COMPANY_A,
        agentId: "vendas",
        enabled: true,
        maxTokens: 600,
        temperature: 0.4,
        contextLimit: null,
      },
      update: { enabled: true, maxTokens: 600, temperature: 0.4, contextLimit: null },
      select: { id: true },
    });
  });

  it("não inclui dados sensíveis na auditoria", async () => {
    await updateAiAgentAction(
      INITIAL,
      formData({ agentId: "suporte", enabled: "true", maxTokens: "900", temperature: "0.2", contextLimit: "8" }),
    );
    const auditArg = mocks.audit.mock.calls[0][0];
    expect(Object.keys(auditArg.metadata).sort()).toEqual(["agentId", "enabled"]);
  });
});
