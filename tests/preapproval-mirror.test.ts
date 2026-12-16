import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    subscription: {
      updateMany: mocks.updateMany,
      findUnique: mocks.findUnique,
    },
  },
}));

const { mirrorPreapprovalState } = await import("@/lib/payments/preapproval-mirror");

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    companyId: "company_1",
    providerPreapprovalId: "pre_1",
    providerStatus: "authorized",
    currentPeriodEnd: new Date("2027-01-15T00:00:00.000Z"),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    ...overrides,
  };
}

describe("mirrorPreapprovalState compare-and-set", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("rele a assinatura quando status de provedor ou cancelamento muda concorrentemente", async () => {
    const stale = subscription();
    const newer = subscription({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
      cancelledAt: new Date("2026-12-16T10:00:00.000Z"),
    });
    mocks.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    mocks.findUnique.mockResolvedValueOnce(newer);

    const result = await mirrorPreapprovalState({
      subscription: stale as never,
      providerStatus: "authorized",
      nextChargeAt: new Date("2027-01-15T00:00:00.000Z"),
      mapped: "active",
      now: new Date("2026-12-16T12:00:00.000Z"),
    });

    expect(result).toBe(true);
    expect(mocks.updateMany).toHaveBeenCalledTimes(2);
    expect(mocks.updateMany.mock.calls[0][0].where).toMatchObject({
      providerStatus: "authorized",
      cancelAtPeriodEnd: false,
    });
    expect(mocks.updateMany.mock.calls[1][0].where).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
      cancelledAt: newer.cancelledAt,
    });
  });
});
