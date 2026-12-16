import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Isolamento multi-tenant em dados financeiros e administração:
 * - ações de cobrança usam a empresa da sessão (nunca companyId do formulário);
 * - somente gestor mexe em cobrança;
 * - exportação de relatórios usa a empresa da sessão e exige gestor para dados pessoais;
 * - ações administrativas exigem administrador da plataforma antes de tocar em dados de qualquer empresa.
 */

const mocks = vi.hoisted(() => ({
  config: {
    MERCADOPAGO_ENV_ISSUE_CODE: null as string | null,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_ENV: "test" as string | null,
    PLAN_NAME: "ManageOne Completo",
    PLAN_PRICE_CENTS: 4990,
    PIX_PROVIDER: "mercadopago",
    PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: false,
  },
  subscriptionFindUnique: vi.fn(),
  subscriptionUpdateMany: vi.fn(),
  paymentFindFirst: vi.fn(),
  paymentFindUnique: vi.fn(),
  paymentCreate: vi.fn(),
  paymentUpdate: vi.fn(),
  paymentDelete: vi.fn(),
  requireMembership: vi.fn(),
  requirePlatformAdmin: vi.fn(),
  requireModule: vi.fn(),
  canManage: vi.fn(),
  destroySession: vi.fn(),
  notifyCompany: vi.fn(),
  cancelNonRecurringSubscription: vi.fn(),
  cancelRecurringSubscription: vi.fn(),
  reconcileRecurringSubscription: vi.fn(),
  startRecurringSubscription: vi.fn(),
  syncPreapproval: vi.fn(),
  createPixOrder: vi.fn(),
  canStartPix: vi.fn(),
  canStartRecurring: vi.fn(),
  processWebhook: vi.fn(),
  activatePayment: vi.fn(),
  consumeRateLimit: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  buildCsv: vi.fn(),
  resolveRange: vi.fn(),
  EXPORT_TITLE: {
    agendamentos: "agendamentos",
    clientes: "clientes",
    orcamentos: "orcamentos",
    ordens: "ordens",
    estoque: "estoque",
  },
}));

vi.mock("@/lib/config", () => mocks.config);

vi.mock("@/lib/db", () => ({
  db: {
    subscription: { findUnique: mocks.subscriptionFindUnique, updateMany: mocks.subscriptionUpdateMany },
    payment: {
      findFirst: mocks.paymentFindFirst,
      findUnique: mocks.paymentFindUnique,
      create: mocks.paymentCreate,
      update: mocks.paymentUpdate,
      delete: mocks.paymentDelete,
    },
  },
}));

vi.mock("@/lib/auth/session", () => ({
  requireMembership: mocks.requireMembership,
  requirePlatformAdmin: mocks.requirePlatformAdmin,
}));

vi.mock("@/lib/auth/guards", () => ({
  requireModule: mocks.requireModule,
  canManage: mocks.canManage,
}));

vi.mock("@/lib/auth/manage-session", () => ({ destroySession: mocks.destroySession }));

vi.mock("@/lib/services/notifications", () => ({ notifyCompany: mocks.notifyCompany }));

vi.mock("@/lib/payments/subscriptions", () => ({
  cancelNonRecurringSubscription: mocks.cancelNonRecurringSubscription,
  cancelRecurringSubscription: mocks.cancelRecurringSubscription,
  reconcileRecurringSubscription: mocks.reconcileRecurringSubscription,
  startRecurringSubscription: mocks.startRecurringSubscription,
  syncPreapproval: mocks.syncPreapproval,
}));

vi.mock("@/lib/payments/mercadopago/orders", () => ({
  createPixOrder: mocks.createPixOrder,
  PIX_ORDER_EXPIRY_MINUTES: 30,
  PIX_TEST_ORDER_AMOUNT_CENTS: 5000,
}));

vi.mock("@/lib/payments/mercadopago/client", () => ({
  MercadoPagoError: class MercadoPagoError extends Error {
    status?: number;
    code?: string;
  },
}));

vi.mock("@/lib/payments/billing-rules", () => ({
  canStartPix: mocks.canStartPix,
  canStartRecurring: mocks.canStartRecurring,
}));

vi.mock("@/lib/payments/webhook-processor", () => ({ processWebhook: mocks.processWebhook }));
vi.mock("@/lib/payments/activate", () => ({ activatePayment: mocks.activatePayment }));
vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

vi.mock("@/lib/services/reports", () => ({
  buildCsv: mocks.buildCsv,
  EXPORT_TITLE: mocks.EXPORT_TITLE,
  resolveRange: mocks.resolveRange,
}));

vi.mock("@/lib/privacy-identity", () => ({
  IDENTITY_EVIDENCE_MIN: 20,
  identityVerificationMethodLabel: () => "",
  isIdentityVerificationMethod: () => false,
  normalizeIdentityEvidence: (value: string) => value,
}));

import {
  adminCancelRecurringAction,
  adminCancelNonRecurringAction,
  adminSyncRecurringAction,
  setSubscriptionStatusAction,
} from "@/app/(admin)/admin/actions";
import {
  cancelNonRecurringAction,
  cancelRecurringAction,
} from "@/app/(app)/assinatura/billing-actions";
import { GET as exportReport } from "@/app/(app)/relatorios/exportar/route";

const COMPANY_A = "company_a";

type Role = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";

function sessionOf(role: Role = "PROPRIETARIO") {
  return {
    sessionId: "sess_a",
    user: {
      id: "user_a",
      name: "Ana",
      email: "ana@example.com",
      status: "ATIVO",
      isPlatformAdmin: false,
    },
    membership: {
      id: "mem_a",
      userId: "user_a",
      companyId: COMPANY_A,
      role,
      active: true,
      moduleAccess: ["RELATORIOS"],
      company: { id: COMPANY_A, name: "Empresa A", settings: null, modules: [] },
    },
    subscription: null,
  };
}

function formData(entries: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) form.set(key, value);
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(mocks.config, {
    MERCADOPAGO_ENV_ISSUE_CODE: null,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_ENV: "test",
    PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: false,
  });
  mocks.requireMembership.mockResolvedValue(sessionOf("PROPRIETARIO"));
  mocks.requireModule.mockResolvedValue(sessionOf("PROPRIETARIO"));
  mocks.canManage.mockImplementation(
    (session: { membership: { role: string } }) => session.membership.role !== "FUNCIONARIO",
  );
  mocks.audit.mockResolvedValue(undefined);
  mocks.notifyCompany.mockResolvedValue(undefined);
  mocks.revalidatePath.mockReturnValue(undefined);
  mocks.cancelNonRecurringSubscription.mockResolvedValue({ ok: true });
  mocks.cancelRecurringSubscription.mockResolvedValue({ ok: true });
  mocks.buildCsv.mockResolvedValue("coluna\nvalor");
  mocks.resolveRange.mockReturnValue({
    preset: "mes",
    from: new Date("2026-12-01T03:00:00.000Z"),
    to: new Date("2027-01-01T02:59:59.999Z"),
  });
});

describe("cobrança: empresa e gestor vêm da sessão", () => {
  it("cancelNonRecurringAction recusa funcionário antes de consultar a assinatura", async () => {
    mocks.requireMembership.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const result = await cancelNonRecurringAction({}, formData({ companyId: "company_b" }));

    expect(result).toEqual({
      error: "Apenas o proprietário ou um administrador pode alterar a cobrança.",
    });
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.cancelNonRecurringSubscription).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("cancelNonRecurringAction ignora companyId adulterado e cancela somente a assinatura da empresa da sessão", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue({
      id: "sub_a",
      companyId: COMPANY_A,
      providerPreapprovalId: null,
      status: "ATIVA",
    });
    const keepUntil = new Date("2027-01-12T12:41:47.362Z");
    mocks.cancelNonRecurringSubscription.mockResolvedValue({
      ok: true,
      alreadyCancelled: false,
      keepAccessUntil: keepUntil,
    });

    const result = await cancelNonRecurringAction(
      {},
      formData({ companyId: "company_b", subscriptionId: "sub_b" }),
    );

    expect(mocks.subscriptionFindUnique).toHaveBeenCalledWith({ where: { companyId: COMPANY_A } });
    expect(mocks.cancelNonRecurringSubscription).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: "user_a",
    });
    expect(result.success).toContain("Assinatura cancelada");
    expect(result.success).toContain(
      keepUntil.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/assinatura");
  });

  it("cancelRecurringAction ignora companyId adulterado e encerra apenas a recorrência da empresa da sessão", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue({
      id: "sub_a",
      companyId: COMPANY_A,
      providerPreapprovalId: "pre_1",
      currentPeriodEnd: new Date("2027-01-12T12:41:47.362Z"),
    });

    const result = await cancelRecurringAction({}, formData({ companyId: "company_b" }));

    expect(mocks.subscriptionFindUnique).toHaveBeenCalledWith({ where: { companyId: COMPANY_A } });
    expect(mocks.cancelRecurringSubscription).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: "user_a",
    });
    expect(result.success).toMatch(/Cobranças futuras encerradas/);
  });

  it("cancelRecurringAction recusa quando a assinatura da empresa não é recorrente", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue({
      id: "sub_a",
      companyId: COMPANY_A,
      providerPreapprovalId: null,
      currentPeriodEnd: null,
    });

    const result = await cancelRecurringAction({}, formData({ companyId: "company_b" }));

    expect(result).toEqual({
      error: "Esta empresa não possui assinatura recorrente para cancelar.",
    });
    expect(mocks.cancelRecurringSubscription).not.toHaveBeenCalled();
  });

  it("cancelRecurringAction recusa funcionário sem tocar no provedor nem no banco", async () => {
    mocks.requireMembership.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const result = await cancelRecurringAction({}, formData({ companyId: "company_b" }));

    expect(result).toEqual({
      error: "Apenas o proprietário ou um administrador pode alterar a cobrança.",
    });
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.cancelRecurringSubscription).not.toHaveBeenCalled();
  });
});

describe("exportação de relatórios", () => {
  it("ignora companyId/empresaId na URL e exporta somente a empresa da sessão", async () => {
    const request = new Request(
      "https://app.example/relatorios/exportar?tipo=clientes&periodo=mes&companyId=company_b&empresaId=company_b",
    );

    const response = await exportReport(request);

    expect(response.status).toBe(200);
    expect(mocks.requireModule).toHaveBeenCalledWith("RELATORIOS");
    expect(mocks.buildCsv).toHaveBeenCalledWith(COMPANY_A, "clientes", {
      preset: "mes",
      from: new Date("2026-12-01T03:00:00.000Z"),
      to: new Date("2027-01-01T02:59:59.999Z"),
    });
    expect(mocks.buildCsv.mock.calls[0][0]).toBe(COMPANY_A);
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: "user_a",
      action: "report.exported",
      entity: "Report",
      entityId: "clientes",
      metadata: { type: "clientes", preset: "mes" },
    });
    expect(await response.text()).toBe("coluna\nvalor");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("funcionário não exporta base de clientes (dados pessoais), mesmo da própria empresa", async () => {
    mocks.requireModule.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const response = await exportReport(
      new Request("https://app.example/relatorios/exportar?tipo=clientes&periodo=mes&companyId=company_b"),
    );

    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/restrita a proprietários e administradores/);
    expect(mocks.buildCsv).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("ações administrativas: guarda de administrador da plataforma vem antes de dados de qualquer empresa", () => {
  beforeEach(() => {
    mocks.requirePlatformAdmin.mockRejectedValue(new Error("NEXT_REDIRECT:/painel"));
  });

  it("setSubscriptionStatusAction não lê nem altera assinatura de outra empresa para usuário comum", async () => {
    await expect(
      setSubscriptionStatusAction({}, formData({ companyId: "company_b", action: "suspender" })),
    ).rejects.toThrow("NEXT_REDIRECT:/painel");

    expect(mocks.requirePlatformAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("adminCancelNonRecurringAction não cancela assinatura de empresa alguma para usuário comum", async () => {
    await expect(
      adminCancelNonRecurringAction({}, formData({ companyId: "company_b" })),
    ).rejects.toThrow("NEXT_REDIRECT:/painel");

    expect(mocks.requirePlatformAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.cancelNonRecurringSubscription).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("adminCancelRecurringAction não chama o provedor para usuário comum", async () => {
    await expect(
      adminCancelRecurringAction({}, formData({ companyId: "company_b" })),
    ).rejects.toThrow("NEXT_REDIRECT:/painel");

    expect(mocks.requirePlatformAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.cancelRecurringSubscription).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("R5/R7: suporte não aciona o provedor sem ambiente apto nem para simulação local", () => {
  beforeEach(() => {
    mocks.requirePlatformAdmin.mockResolvedValue({ user: { id: "admin_1" } });
    mocks.subscriptionFindUnique.mockResolvedValue({
      id: "sub_a",
      companyId: COMPANY_A,
      providerPreapprovalId: "pre_1",
      currentPeriodEnd: new Date("2027-01-12T12:00:00.000Z"),
    });
  });

  it("bloqueia cancelar e sincronizar recorrência real quando billingReady é false", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;

    const cancel = await adminCancelRecurringAction({}, formData({ companyId: COMPANY_A }));
    expect(cancel.error).toMatch(/indisponível/i);
    expect(mocks.cancelRecurringSubscription).not.toHaveBeenCalled();

    const sync = await adminSyncRecurringAction({}, formData({ companyId: COMPANY_A }));
    expect(sync.error).toMatch(/indisponível/i);
    expect(mocks.syncPreapproval).not.toHaveBeenCalled();
  });

  it("cancela simulação local sem chamar o provedor", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.subscriptionFindUnique.mockResolvedValue({
      id: "sub_sim",
      companyId: COMPANY_A,
      providerPreapprovalId: "preview_sim_sub_sim",
      currentPeriodEnd: null,
    });
    mocks.cancelRecurringSubscription.mockResolvedValue({ ok: true });

    const result = await adminCancelRecurringAction({}, formData({ companyId: COMPANY_A }));

    expect(mocks.cancelRecurringSubscription).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: "admin_1",
      byAdmin: true,
    });
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(result.success).toMatch(/Simulação local cancelada/);
  });

  it("sincroniza simulação local informando que não houve chamada ao provedor", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.subscriptionFindUnique.mockResolvedValue({
      id: "sub_sim",
      companyId: COMPANY_A,
      providerPreapprovalId: "preview_sim_sub_sim",
      currentPeriodEnd: null,
    });
    mocks.syncPreapproval.mockResolvedValue({
      status: "authorized",
      nextChargeAt: null,
      simulated: true,
    });

    const result = await adminSyncRecurringAction({}, formData({ companyId: COMPANY_A }));

    expect(result.success).toMatch(/Simulação local \(sem provedor\)/);
    expect(mocks.syncPreapproval).toHaveBeenCalledTimes(1);
  });
});
