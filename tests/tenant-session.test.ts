import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sessão e guards reais (sem banco): a empresa ativa e as permissões vêm
 * exclusivamente do cookie opaco + vínculo ativo no banco. Nenhum dado do
 * navegador define empresa, papel ou módulo.
 */

const mocks = vi.hoisted(() => ({
  cookieValue: undefined as string | undefined,
  redirect: vi.fn(),
  sessionFindUnique: vi.fn(),
  sessionDelete: vi.fn(),
  membershipFindFirst: vi.fn(),
  subscriptionFindUnique: vi.fn(),
  hasActiveAccess: vi.fn(),
}));

vi.mock("react", () => ({
  cache: (fn: unknown) => fn,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "manageone_session" && mocks.cookieValue ? { value: mocks.cookieValue } : undefined,
  })),
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirect(url);
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("@/lib/config", () => ({
  SESSION_COOKIE: "manageone_session",
  SUBSCRIPTION_GRACE_DAYS: 5,
  PREVIEW_ACCESS_OVERRIDE: false,
}));

vi.mock("@/lib/db", () => ({
  db: {
    session: { findUnique: mocks.sessionFindUnique, delete: mocks.sessionDelete },
    membership: { findFirst: mocks.membershipFindFirst },
    subscription: { findUnique: mocks.subscriptionFindUnique },
  },
}));

vi.mock("@/lib/payments/billing-rules", () => ({
  hasActiveAccess: mocks.hasActiveAccess,
  // Mesma composição da regra real: ATIVA + hasActiveAccess (mockado acima).
  hasModuleAccess: (
    subscription: { status?: string } | null | undefined,
    now: Date,
    graceDays?: number,
  ) => subscription?.status === "ATIVA" && mocks.hasActiveAccess(subscription, now, graceDays),
}));

import {
  getSession,
  requireActiveSubscription,
  requireMembership,
  requirePlatformAdmin,
} from "@/lib/auth/session";
import { requireManager, requireModule } from "@/lib/auth/guards";
import { moduleLabel } from "@/lib/labels";

const COMPANY_A = "company_a";
const COMPANY_B = "company_b";
const RAW_TOKEN = "token-opaco-de-teste";
const TOKEN_HASH = createHash("sha256").update(RAW_TOKEN).digest("hex");

function userOf(overrides: Record<string, unknown> = {}) {
  return {
    id: "user_1",
    name: "Ana",
    email: "ana@example.com",
    status: "ATIVO",
    isPlatformAdmin: false,
    ...overrides,
  };
}

function membershipOf(companyId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `mem_${companyId}`,
    userId: "user_1",
    companyId,
    role: "PROPRIETARIO",
    active: true,
    moduleAccess: [] as string[],
    company: {
      id: companyId,
      name: companyId === COMPANY_A ? "Empresa A" : "Empresa B",
      settings: null,
      modules: [] as { key: string; enabled: boolean }[],
    },
    ...overrides,
  };
}

function subscriptionOf(companyId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `sub_${companyId}`,
    companyId,
    status: "ATIVA",
    currentPeriodEnd: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

function activeSessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "session_1",
    userId: "user_1",
    activeCompanyId: COMPANY_A,
    expiresAt: new Date(Date.now() + 60_000),
    user: userOf(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.cookieValue = RAW_TOKEN;
  mocks.sessionDelete.mockResolvedValue({});
  mocks.membershipFindFirst.mockResolvedValue(null);
  mocks.subscriptionFindUnique.mockResolvedValue(null);
  mocks.hasActiveAccess.mockReturnValue(true);
});

describe("getSession: empresa ativa vem do vínculo, não do pedido", () => {
  it("sem cookie não consulta o banco e não devolve sessão", async () => {
    mocks.cookieValue = undefined;

    await expect(getSession()).resolves.toBeNull();
    expect(mocks.sessionFindUnique).not.toHaveBeenCalled();
  });

  it("valida o hash do cookie opaco e ignora token desconhecido", async () => {
    mocks.sessionFindUnique.mockResolvedValue(null);

    await expect(getSession()).resolves.toBeNull();
    expect(mocks.sessionFindUnique).toHaveBeenCalledWith({
      where: { tokenHash: TOKEN_HASH },
      include: { user: true },
    });
  });

  it("sessão expirada é removida e não dá acesso", async () => {
    mocks.sessionFindUnique.mockResolvedValue(
      activeSessionRow({ expiresAt: new Date(Date.now() - 1_000), activeCompanyId: COMPANY_B }),
    );

    await expect(getSession()).resolves.toBeNull();
    expect(mocks.sessionDelete).toHaveBeenCalledWith({ where: { id: "session_1" } });
    expect(mocks.membershipFindFirst).not.toHaveBeenCalled();
  });

  it("usuário inativo não tem sessão, mesmo com cookie válido", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow({ user: userOf({ status: "INATIVO" }) }));

    await expect(getSession()).resolves.toBeNull();
    expect(mocks.membershipFindFirst).not.toHaveBeenCalled();
  });

  it("empresa ativa sem vínculo ativo cai para o primeiro vínculo ativo do próprio usuário", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow({ activeCompanyId: COMPANY_B }));
    mocks.membershipFindFirst
      .mockResolvedValueOnce(null) // não há vínculo ativo na empresa "ativa"
      .mockResolvedValueOnce(membershipOf(COMPANY_A));
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A));

    const session = await getSession();

    expect(mocks.membershipFindFirst).toHaveBeenNthCalledWith(1, {
      where: { userId: "user_1", companyId: COMPANY_B, active: true },
      include: { company: { include: { settings: true, modules: true } } },
    });
    expect(mocks.membershipFindFirst).toHaveBeenNthCalledWith(2, {
      where: { userId: "user_1", active: true },
      include: { company: { include: { settings: true, modules: true } } },
      orderBy: { createdAt: "asc" },
    });
    expect(session?.membership?.companyId).toBe(COMPANY_A);
    expect(mocks.subscriptionFindUnique).toHaveBeenCalledWith({ where: { companyId: COMPANY_A } });
  });

  it("usa o vínculo ativo da empresa ativa e a assinatura dessa mesma empresa", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow({ activeCompanyId: COMPANY_B }));
    mocks.membershipFindFirst.mockResolvedValueOnce(membershipOf(COMPANY_B));
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_B));

    const session = await getSession();

    expect(mocks.membershipFindFirst).toHaveBeenCalledTimes(1);
    expect(mocks.membershipFindFirst).toHaveBeenCalledWith({
      where: { userId: "user_1", companyId: COMPANY_B, active: true },
      include: { company: { include: { settings: true, modules: true } } },
    });
    expect(session?.membership?.companyId).toBe(COMPANY_B);
    expect(mocks.subscriptionFindUnique).toHaveBeenCalledWith({ where: { companyId: COMPANY_B } });
  });
});

describe("guards: autorização por sessão + vínculo + assinatura + módulo", () => {
  it("requireMembership redireciona usuário sem vínculo para o login", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow({ activeCompanyId: null }));

    await expect(requireMembership()).rejects.toThrow("NEXT_REDIRECT:/login?erro=sem-vinculo");
    expect(mocks.redirect).toHaveBeenCalledWith("/login?erro=sem-vinculo");
  });

  it("requireMembership manda administrador da plataforma sem vínculo para /admin", async () => {
    mocks.sessionFindUnique.mockResolvedValue(
      activeSessionRow({ activeCompanyId: null, user: userOf({ isPlatformAdmin: true }) }),
    );

    await expect(requireMembership()).rejects.toThrow("NEXT_REDIRECT:/admin");
    expect(mocks.redirect).toHaveBeenCalledWith("/admin");
  });

  it("requirePlatformAdmin bloqueia usuário comum antes de qualquer ação administrativa", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow());
    mocks.membershipFindFirst.mockResolvedValue(membershipOf(COMPANY_A));
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A));

    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_REDIRECT:/painel");
    expect(mocks.redirect).toHaveBeenCalledWith("/painel");
  });

  it("requirePlatformAdmin devolve a sessão para administrador da plataforma", async () => {
    mocks.sessionFindUnique.mockResolvedValue(
      activeSessionRow({ activeCompanyId: null, user: userOf({ isPlatformAdmin: true }) }),
    );

    const session = await requirePlatformAdmin();
    expect(session.user.isPlatformAdmin).toBe(true);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("requireActiveSubscription bloqueia assinatura suspensa/vencida e respeita a tolerância", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow());
    mocks.membershipFindFirst.mockResolvedValue(membershipOf(COMPANY_A));
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A, { status: "VENCIDA" }));

    await expect(requireActiveSubscription()).rejects.toThrow("NEXT_REDIRECT:/assinatura");
    expect(mocks.hasActiveAccess).not.toHaveBeenCalled();

    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A, { status: "ATIVA" }));
    mocks.hasActiveAccess.mockReturnValue(false);

    await expect(requireActiveSubscription()).rejects.toThrow("NEXT_REDIRECT:/assinatura");
    expect(mocks.hasActiveAccess).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: COMPANY_A, status: "ATIVA" }),
      expect.any(Date),
      5,
    );

    mocks.hasActiveAccess.mockReturnValue(true);
    const session = await requireActiveSubscription();
    expect(session.membership.companyId).toBe(COMPANY_A);
    expect(session.subscription.companyId).toBe(COMPANY_A);
  });

  it("requireModule nega módulo desligado pela empresa mesmo ao proprietário", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow());
    mocks.membershipFindFirst.mockResolvedValue(
      membershipOf(COMPANY_A, {
        company: {
          id: COMPANY_A,
          name: "Empresa A",
          settings: null,
          modules: [{ key: "CLIENTES", enabled: false }],
        },
      }),
    );
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A));

    await expect(requireModule("CLIENTES")).rejects.toThrow(
      `NEXT_REDIRECT:/painel?erro=Modulo+${encodeURIComponent(moduleLabel.CLIENTES)}+nao+liberado+para+seu+perfil`,
    );
  });

  it("requireModule nega módulo não liberado ao funcionário e libera o permitido", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow());
    mocks.membershipFindFirst.mockResolvedValue(
      membershipOf(COMPANY_A, { role: "FUNCIONARIO", moduleAccess: ["AGENDA"] }),
    );
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A));

    await expect(requireModule("CLIENTES")).rejects.toThrow(
      `NEXT_REDIRECT:/painel?erro=Modulo+${encodeURIComponent(moduleLabel.CLIENTES)}+nao+liberado+para+seu+perfil`,
    );

    const allowed = await requireModule("AGENDA");
    expect(allowed.membership.companyId).toBe(COMPANY_A);
  });

  it("requireManager restringe gestão a proprietário/administrador", async () => {
    mocks.sessionFindUnique.mockResolvedValue(activeSessionRow());
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionOf(COMPANY_A));

    mocks.membershipFindFirst.mockResolvedValue(membershipOf(COMPANY_A, { role: "FUNCIONARIO" }));
    await expect(requireManager()).rejects.toThrow(
      "NEXT_REDIRECT:/painel?erro=Acao+restrita+a+proprietario+ou+administrador",
    );

    mocks.membershipFindFirst.mockResolvedValue(membershipOf(COMPANY_A, { role: "ADMINISTRADOR" }));
    const allowed = await requireManager();
    expect(allowed.membership.role).toBe("ADMINISTRADOR");
  });
});
