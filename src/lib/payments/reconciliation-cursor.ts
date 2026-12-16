import type { Prisma } from "@prisma/client";

export type PixReconciliationPosition = {
  createdAt: Date;
  id: string;
};

export type PixReconciliationCursor = {
  lastCreatedAt: Date | null;
  lastPaymentId: string | null;
};

/**
 * Build a stable keyset-pagination filter. The id tie-breaker prevents
 * skipping records that share the same createdAt timestamp.
 */
export function buildPixReconciliationCursorWhere(
  cursor: PixReconciliationCursor,
): Prisma.PaymentWhereInput {
  if (!cursor.lastCreatedAt || !cursor.lastPaymentId) return {};

  return {
    OR: [
      { createdAt: { gt: cursor.lastCreatedAt } },
      { createdAt: cursor.lastCreatedAt, id: { gt: cursor.lastPaymentId } },
    ],
  };
}

/**
 * Advance only after a full batch. A short batch means the end was reached,
 * so the next run starts a new cycle and revisits records that previously
 * failed transiently.
 */
export function nextPixReconciliationCursor(
  batch: PixReconciliationPosition[],
  limit: number,
): PixReconciliationCursor {
  if (batch.length < limit) {
    return { lastCreatedAt: null, lastPaymentId: null };
  }

  const last = batch[batch.length - 1];
  return { lastCreatedAt: last.createdAt, lastPaymentId: last.id };
}
