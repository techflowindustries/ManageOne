import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";

type AuditInput = {
  companyId?: string | null;
  actorUserId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ip?: string | null;
};

/**
 * Registro de auditoria. Nunca inclui senhas, tokens ou conteúdo sensível:
 * apenas a ação, o alvo e metadados não sensíveis.
 */
export async function audit(input: AuditInput): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        companyId: input.companyId ?? null,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        metadata: input.metadata,
        ip: input.ip ?? null,
      },
    });
  } catch (error) {
    // Auditoria nunca deve derrubar a operação principal; o erro vai para o log do servidor.
    console.error("[audit] falha ao registrar evento", input.action, error);
  }
}
