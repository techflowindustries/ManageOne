import "server-only";
import nodemailer from "nodemailer";
import { APP_NAME, APP_URL } from "@/lib/config";

export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function transporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

export async function sendPasswordResetEmail({
  to,
  name,
  link,
}: {
  to: string;
  name: string;
  link: string;
}): Promise<void> {
  if (!isSmtpConfigured()) {
    throw new Error("SMTP não configurado.");
  }

  const from = process.env.SMTP_FROM || `${APP_NAME} <nao-responda@localhost>`;

  await transporter().sendMail({
    from,
    to,
    subject: `Redefinição de senha · ${APP_NAME}`,
    text: [
      `Olá, ${name}.`,
      "",
      `Recebemos uma solicitação para redefinir a senha da sua conta no ${APP_NAME}.`,
      `Acesse o link abaixo (válido por 1 hora):`,
      link,
      "",
      "Se você não solicitou, ignore este e-mail. Sua senha permanece a mesma.",
      "",
      APP_URL,
    ].join("\n"),
    html: `
      <div style="font-family:Segoe UI,Arial,sans-serif;color:#0b1b33;max-width:520px">
        <p>Olá, ${escapeHtml(name)}.</p>
        <p>Recebemos uma solicitação para redefinir a senha da sua conta no <strong>${APP_NAME}</strong>.</p>
        <p style="margin:24px 0">
          <a href="${escapeHtml(link)}" style="background:#1f5ae0;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">
            Redefinir senha
          </a>
        </p>
        <p style="font-size:13px;color:#64748b">O link é válido por 1 hora. Se você não solicitou, ignore este e-mail.</p>
      </div>
    `,
  });
}

export async function sendSupportNotification({ subject, message }: { subject: string; message: string }): Promise<boolean> {
  if (!isSmtpConfigured() || !process.env.SUPPORT_EMAIL) return false;
  const from = process.env.SMTP_FROM || `${APP_NAME} <nao-responda@localhost>`;
  await transporter().sendMail({
    from,
    to: process.env.SUPPORT_EMAIL,
    subject: `[${APP_NAME}] ${subject}`,
    text: message,
  });
  return true;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
