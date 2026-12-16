"use server";

import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { consumeRateLimit, resetRateLimit } from "@/lib/security/rate-limit";
import { hashPassword, verifyPassword, burnPasswordCheck } from "@/lib/auth/password";
import { generateToken, hashToken } from "@/lib/auth/tokens";
import { createSession, destroySession } from "@/lib/auth/manage-session";
import { loginSchema, registerSchema } from "@/lib/validation/auth";
import { getClientIp, getUserAgent } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/permissions";
import { APP_URL, PREVIEW_ACCESS_OVERRIDE, SUBSCRIPTION_GRACE_DAYS } from "@/lib/config";
import { hasModuleAccess } from "@/lib/payments/billing-rules";
import { isSmtpConfigured, sendPasswordResetEmail } from "@/lib/email";
import { isPlatformGmailSenderAvailable, sendPlatformGmailPasswordResetEmail } from "@/lib/services/gmail-mailer";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";

export type { ActionState };

function fieldErrorsFrom(issues: { path: (string | number | symbol)[]; message: string }[]) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

export async function registerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ip = await getClientIp();
  const limit = await consumeRateLimit(`register:${ip}`, 5, 3600);
  if (!limit.ok) {
    return { error: "Muitas tentativas de cadastro. Tente novamente mais tarde." };
  }

  const parsed = registerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    passwordConfirm: formData.get("passwordConfirm"),
    companyName: formData.get("companyName"),
    businessType: formData.get("businessType"),
    phone: formData.get("phone") ?? "",
  });

  if (!parsed.success) {
    return { fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  }

  const data = parsed.data;
  const existing = await db.user.findUnique({ where: { email: data.email } });
  if (existing) {
    return {
      fieldErrors: { email: "Este e-mail já possui uma conta. Tente entrar ou recuperar a senha." },
    };
  }

  const passwordHash = await hashPassword(data.password);

  let userId = "";
  try {
    const result = await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: data.name,
          email: data.email,
          passwordHash,
          phone: data.phone ? data.phone : null,
        },
      });

      const company = await tx.company.create({
        data: {
          name: data.companyName,
          businessType: data.businessType,
          phone: data.phone ? data.phone : null,
          settings: { create: {} },
          modules: {
            create: [
              { key: "AGENDA" },
              { key: "ORCAMENTOS" },
              { key: "CLIENTES" },
              { key: "ESTOQUE" },
              { key: "ORDENS" },
              { key: "RELATORIOS" },
              { key: "IA" },
            ],
          },
          subscription: { create: {} },
        },
      });

      await tx.membership.create({
        data: {
          userId: user.id,
          companyId: company.id,
          role: "PROPRIETARIO",
        },
      });

      return { user, company };
    });

    userId = result.user.id;
    await createSession({
      userId: result.user.id,
      activeCompanyId: result.company.id,
      ip,
      userAgent: await getUserAgent(),
    });
    await audit({
      companyId: result.company.id,
      actorUserId: result.user.id,
      action: "auth.register",
      entity: "Company",
      entityId: result.company.id,
      ip,
    });
  } catch (error) {
    console.error("[register]", error);
    return { error: "Não foi possível concluir o cadastro. Tente novamente." };
  }

  if (!userId) return { error: "Não foi possível concluir o cadastro." };

  await resetRateLimit(`login:${hashToken(data.email)}`);
  redirect("/onboarding");
}

export async function loginAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ip = await getClientIp();
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  }

  const { email, password } = parsed.data;
  const next = String(formData.get("next") ?? "");

  // Limite por IP e por conta, para dificultar força bruta e credential stuffing.
  const ipLimit = await consumeRateLimit(`login-ip:${ip}`, 20, 600);
  if (!ipLimit.ok) {
    return { error: "Muitas tentativas. Aguarde alguns minutos antes de tentar novamente." };
  }
  const accountLimit = await consumeRateLimit(`login:${hashToken(email)}`, 8, 900);
  if (!accountLimit.ok) {
    return { error: "Muitas tentativas para esta conta. Aguarde 15 minutos ou recupere sua senha." };
  }

  const user = await db.user.findUnique({
    where: { email },
    include: {
      memberships: {
        where: { active: true },
        include: { company: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!user) {
    await burnPasswordCheck(password);
    return { error: "E-mail ou senha inválidos." };
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    await audit({
      actorUserId: user.id,
      action: "auth.login_failed",
      entity: "User",
      entityId: user.id,
      ip,
    });
    return { error: "E-mail ou senha inválidos." };
  }

  if (user.status !== "ATIVO") {
    return { error: "Esta conta está suspensa. Fale com o suporte." };
  }

  const membership = user.memberships[0] ?? null;
  if (!membership && !user.isPlatformAdmin) {
    // Conta ativa, mas sem vínculo ativo em nenhuma empresa: não cria sessão
    // nem redireciona para /onboarding (que exige vínculo e entraria em loop).
    await audit({
      actorUserId: user.id,
      action: "auth.login_blocked_no_membership",
      entity: "User",
      entityId: user.id,
      ip,
    });
    return { error: "Sua conta não está vinculada a nenhuma empresa ativa. Fale com o suporte." };
  }

  await createSession({
    userId: user.id,
    activeCompanyId: membership?.companyId ?? null,
    ip,
    userAgent: await getUserAgent(),
  });

  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await resetRateLimit(`login:${hashToken(email)}`);
  await audit({
    companyId: membership?.companyId ?? null,
    actorUserId: user.id,
    action: "auth.login",
    entity: "User",
    entityId: user.id,
    ip,
  });

  if (!membership) {
    // Só chega aqui quem é administrador da plataforma (checado acima).
    redirect("/admin");
  }

  const sub = await db.subscription.findUnique({ where: { companyId: membership.companyId } });
  if (user.isPlatformAdmin) redirect(safeNextPath(next, "/admin"));
  // Mesma regra de acesso usada por requireActiveSubscription/shell: assinatura
  // ATIVA com período vigente ou dentro da tolerância (SUBSCRIPTION_GRACE_DAYS).
  if (!PREVIEW_ACCESS_OVERRIDE && !hasModuleAccess(sub, new Date(), SUBSCRIPTION_GRACE_DAYS)) {
    redirect("/assinatura");
  }

  redirect(safeNextPath(next, "/painel"));
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}

export async function forgotPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ip = await getClientIp();
  const limit = await consumeRateLimit(`forgot:${ip}`, 6, 3600);
  if (!limit.ok) {
    return { error: "Muitas solicitações. Tente novamente mais tarde." };
  }

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const genericSuccess =
    "Se existir uma conta com este e-mail, enviaremos as instruções para redefinir a senha.";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { fieldErrors: { email: "Informe um e-mail válido." } };
  }

  // Limite adicional por conta, além do limite por IP. A chave contém hash
  // para não armazenar o e-mail em texto puro na tabela RateLimit.
  const accountLimit = await consumeRateLimit(`forgot-account:${hashToken(email)}`, 3, 3600);
  if (!accountLimit.ok) return { success: genericSuccess };

  const devResetLinkEnabled =
    process.env.NODE_ENV !== "production" && process.env.DEV_SHOW_RESET_LINK === "true";
  // Verifica a disponibilidade dos provedores ANTES de consultar o usuário:
  // quando não há como enviar, a resposta (e o trabalho) precisa ser a mesma
  // para e-mail existente ou inexistente, para não enumerar contas.
  const gmailAvailable = await isPlatformGmailSenderAvailable();
  const smtpAvailable = isSmtpConfigured();
  if (!gmailAvailable && !smtpAvailable && !devResetLinkEnabled) {
    console.error("[forgot-password] nenhum provedor de e-mail disponível");
    return { success: genericSuccess };
  }

  const user = await db.user.findUnique({ where: { email } });
  if (!user) {
    return { success: genericSuccess };
  }

  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  // Mantém apenas um link ativo por usuário. O bloqueio da linha evita que
  // duas solicitações concorrentes deixem tokens antigos válidos.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
    await tx.passwordResetToken.deleteMany({
      where: { userId: user.id, usedAt: null },
    });
    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
      },
    });
  });
  await audit({ actorUserId: user.id, action: "auth.password_reset_requested", entity: "User", entityId: user.id, ip });

  // Em Preview, usar o hostname atribuído pela própria Vercel ao deployment.
  // Não confiar em Host/X-Forwarded-Host enviados pelo cliente: isso poderia
  // gerar links de redefinição apontando para um domínio controlado por terceiros.
  const previewHost = process.env.VERCEL_URL?.trim();
  const publicOrigin =
    process.env.VERCEL_ENV === "preview" &&
    previewHost &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/i.test(previewHost)
      ? `https://${previewHost}`
      : APP_URL;
  const link = `${publicOrigin}/redefinir-senha?token=${encodeURIComponent(token)}`;

  try {
    // Preferir a caixa Gmail central do Manage One; SMTP permanece como fallback.
    if (!gmailAvailable) throw new Error("Caixa Gmail da plataforma não conectada.");
    await sendPlatformGmailPasswordResetEmail({ to: user.email, name: user.name, link });
    return { success: genericSuccess };
  } catch (gmailError) {
    if (smtpAvailable) {
      try {
        await sendPasswordResetEmail({ to: user.email, name: user.name, link });
        return { success: genericSuccess };
      } catch (smtpError) {
        console.error("[forgot-password] falha nos provedores de e-mail", {
          gmail: gmailError instanceof Error ? gmailError.message : "erro",
          smtp: smtpError instanceof Error ? smtpError.message : "erro",
        });
      }
    } else {
      console.error("[forgot-password] envio indisponível", gmailError instanceof Error ? gmailError.message : "erro");
    }
    if (devResetLinkEnabled) {
      return {
        success: "O envio de e-mail não está disponível neste ambiente. Use o link abaixo apenas para testar a redefinição.",
        devResetLink: link,
      };
    }
    await db.passwordResetToken.deleteMany({ where: { userId: user.id, tokenHash: hashToken(token), usedAt: null } });
    // Mesma resposta do caminho de sucesso: uma mensagem diferente aqui
    // revelaria a existência da conta quando o provedor está fora do ar.
    return { success: genericSuccess };
  }
}
