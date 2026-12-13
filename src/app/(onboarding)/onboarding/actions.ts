"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireMembership, getClientIp } from "@/lib/auth/session";
import { audit } from "@/lib/audit";

export type OnboardingState = { error?: string; fieldErrors?: Record<string, string> };

const schema = z.object({
  companyName: z.string().trim().min(2, "Informe o nome da empresa.").max(120),
  businessType: z.string().trim().min(2, "Selecione o tipo de negócio.").max(80),
  phone: z.string().trim().max(30).optional(),
});

export async function completeOnboardingAction(_prev: OnboardingState, formData: FormData): Promise<OnboardingState> {
  const session = await requireMembership();
  if (session.membership.role !== "PROPRIETARIO" && session.membership.role !== "ADMINISTRADOR") {
    return { error: "Apenas o proprietário ou administrador pode alterar os dados da empresa." };
  }

  const parsed = schema.safeParse({
    companyName: formData.get("companyName"),
    businessType: formData.get("businessType"),
    phone: formData.get("phone") ?? "",
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { fieldErrors };
  }

  await db.$transaction([
    db.company.update({
      where: { id: session.membership.companyId },
      data: {
        name: parsed.data.companyName,
        businessType: parsed.data.businessType,
        phone: parsed.data.phone || null,
      },
    }),
    db.companySettings.upsert({
      where: { companyId: session.membership.companyId },
      update: { onboardingCompleted: true },
      create: { companyId: session.membership.companyId, onboardingCompleted: true },
    }),
  ]);

  await audit({
    companyId: session.membership.companyId,
    actorUserId: session.user.id,
    action: "company.onboarding_completed",
    entity: "Company",
    entityId: session.membership.companyId,
    ip: await getClientIp(),
  });

  redirect("/assinatura");
}
