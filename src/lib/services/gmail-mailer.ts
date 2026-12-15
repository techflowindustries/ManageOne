import "server-only";

import { db } from "@/lib/db";
import { APP_NAME } from "@/lib/config";
import { decryptGmailToken } from "@/lib/services/gmail-crypto";

const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

type TokenResponse = { access_token?: string; error?: string };

function base64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function getAccessToken(refreshToken: string): Promise<string> {
  const clientId = process.env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error("OAuth Gmail não configurado.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const payload = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || !payload.access_token) throw new Error("Não foi possível renovar a autorização Gmail.");
  return payload.access_token;
}

/**
 * Diz se existe uma caixa central conectada com permissão de envio, sem
 * descriptografar token nem chamar o Google. Usado para decidir o caminho de
 * recuperação de senha antes de consultar o usuário.
 */
export async function isPlatformGmailSenderAvailable(): Promise<boolean> {
  try {
    const mailbox = await db.gmailMailbox.findFirst({
      orderBy: { connectedAt: "desc" },
      select: { scopes: true },
    });
    return Boolean(mailbox?.scopes.includes(SEND_SCOPE));
  } catch {
    return false;
  }
}

/** Envia e-mail transacional usando a caixa central autorizada da plataforma. */
export async function sendPlatformGmailPasswordResetEmail({ to, name, link }: { to: string; name: string; link: string }): Promise<void> {
  const mailbox = await db.gmailMailbox.findFirst({
    orderBy: { connectedAt: "desc" },
    select: { email: true, encryptedRefreshToken: true, scopes: true },
  });
  if (!mailbox || !mailbox.scopes.includes(SEND_SCOPE)) {
    throw new Error("A caixa Gmail ainda não autorizou o envio de mensagens. Reconecte-a para conceder a permissão de envio.");
  }

  const accessToken = await getAccessToken(decryptGmailToken(mailbox.encryptedRefreshToken, mailbox.email));
  const safeName = escapeHtml(name);
  const safeLink = escapeHtml(link);
  const subject = `Redefinição de senha · ${APP_NAME}`;
  const text = [
    `Olá, ${name}.`,
    "",
    `Recebemos uma solicitação para redefinir a senha da sua conta no ${APP_NAME}.`,
    "O link abaixo é válido por 1 hora:",
    link,
    "",
    "Se você não solicitou esta alteração, ignore este e-mail. Sua senha permanecerá a mesma.",
  ].join("\r\n");
  const html = `<div style="font-family:Arial,sans-serif;color:#0b1b33;max-width:520px"><p>Olá, ${safeName}.</p><p>Recebemos uma solicitação para redefinir a senha da sua conta no <strong>${APP_NAME}</strong>.</p><p style="margin:24px 0"><a href="${safeLink}" style="background:#1f5ae0;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Redefinir senha</a></p><p style="font-size:13px;color:#64748b">O link é válido por 1 hora. Se você não solicitou esta alteração, ignore este e-mail.</p></div>`;
  const raw = [
    `To: ${to}`,
    `From: ${mailbox.email}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="manageone-reset-boundary"',
    "",
    "--manageone-reset-boundary",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(text, "utf8").toString("base64"),
    "--manageone-reset-boundary",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(html, "utf8").toString("base64"),
    "--manageone-reset-boundary--",
  ].join("\r\n");

  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: base64Url(raw) }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("[gmail/password-reset] envio recusado", { status: response.status, detail: detail.slice(0, 250) });
    throw new Error("O Gmail não aceitou o envio da mensagem de recuperação.");
  }
}
