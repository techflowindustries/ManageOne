import { describe, expect, it } from "vitest";
import {
  buildPixReconciliationCursorWhere,
  nextPixReconciliationCursor,
} from "@/lib/payments/reconciliation-cursor";

describe("Pix reconciliation cursor", () => {
  it("starts from the beginning when no cursor exists", () => {
    expect(buildPixReconciliationCursorWhere({ lastCreatedAt: null, lastPaymentId: null })).toEqual({});
  });

  it("uses createdAt plus id as a stable keyset boundary", () => {
    const createdAt = new Date("2026-12-15T12:00:00.000Z");
    expect(buildPixReconciliationCursorWhere({ lastCreatedAt: createdAt, lastPaymentId: "pay_50" })).toEqual({
      OR: [
        { createdAt: { gt: createdAt } },
        { createdAt, id: { gt: "pay_50" } },
      ],
    });
  });

  it("advances to the last item after a full batch", () => {
    const createdAt = new Date("2026-12-15T12:00:00.000Z");
    expect(nextPixReconciliationCursor([
      { id: "pay_1", createdAt },
      { id: "pay_2", createdAt },
    ], 2)).toEqual({ lastCreatedAt: createdAt, lastPaymentId: "pay_2" });
  });

  it("resets after a short batch so transient failures are retried next cycle", () => {
    expect(nextPixReconciliationCursor([{ id: "pay_1", createdAt: new Date() }], 50)).toEqual({
      lastCreatedAt: null,
      lastPaymentId: null,
    });
  });

  it("does not reset when the batch exactly reaches the limit", () => {
    const createdAt = new Date("2026-12-15T12:00:00.000Z");
    expect(nextPixReconciliationCursor([{ id: "pay_1", createdAt }], 1)).toEqual({
      lastCreatedAt: createdAt,
      lastPaymentId: "pay_1",
    });
  });
});
