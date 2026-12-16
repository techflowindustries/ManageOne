"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { getClientIp, getSession } from "@/lib/auth/session";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import type { ActionState } from "@/lib/action-state";

const schema = z.object({
  name: z.string().trim().min(3, "Informe seu nome.").max(120),
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
  type: z.enum(["ACESSO", "CORRECAO", "EXCLUSAO", "PORTABILIDADE"]),
  details: z.string().trim().min(10, "Descreva sua solicitação.").max(4000),
});

export async function createDataRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ip = await getClientIp();
  const limit = await consumeRateLimit(`data-request:${ip}`, 5, 3600);
  if (!limit.ok) return { error: "Muitas solicitações. Tente novamente mais tarde." };

  const parsed = schema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    type: formData.get("type"),
    details: formData.get("details"),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { fieldErrors };
  }

  const session = await getSession().catch(() => null);

  const request = await db.dataRequest.create({
    data: {
      name: parsed.data.name,
      email: parsed.data.email,
      type: parsed.data.type,
      details: parsed.data.details,
      companyId: session?.membership?.companyId ?? null,
    },
  });

  return {
    success: `Solicitação registrada sob o protocolo ${request.id.slice(-10).toUpperCase()}. Responderemos no e-mail informado. O prazo de resposta depende do direito solicitado e dos prazos legais aplicáveis. Para pedidos de acesso, será observada a resposta simplificada imediata ou a declaração completa no prazo legal de até 15 dias, quando aplicável.`,
  };
}
