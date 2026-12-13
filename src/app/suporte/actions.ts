"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth/session";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { audit } from "@/lib/audit";
import type { ActionState } from "@/lib/action-state";

const schema = z.object({
  subject: z.string().trim().min(4, "Informe um assunto.").max(120),
  message: z.string().trim().min(20, "Descreva o problema com pelo menos 20 caracteres.").max(4000),
});

export async function createSupportTicketAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await getSession().catch(() => null);
  if (!session?.user) {
    return { error: "Entre na sua conta para abrir um chamado." };
  }
  if (!session.membership) {
    return { error: "Sua conta não está vinculada a uma empresa." };
  }

  const limit = await consumeRateLimit(`support:${session.user.id}`, 8, 3600);
  if (!limit.ok) return { error: "Você já abriu vários chamados recentemente. Aguarde a resposta." };

  const parsed = schema.safeParse({
    subject: formData.get("subject"),
    message: formData.get("message"),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { fieldErrors };
  }

  const ticket = await db.supportTicket.create({
    data: {
      companyId: session.membership.companyId,
      userId: session.user.id,
      subject: parsed.data.subject,
      message: parsed.data.message,
    },
  });

  await audit({
    companyId: session.membership.companyId,
    actorUserId: session.user.id,
    action: "support.ticket_created",
    entity: "SupportTicket",
    entityId: ticket.id,
  });

  return {
    success: `Chamado ${ticket.id.slice(-6).toUpperCase()} aberto. A resposta será enviada ao e-mail ${session.user.email}.`,
  };
}
