"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { decryptGmailToken } from "@/lib/services/gmail-crypto";

/**
 * Desconecta a caixa Gmail central: tenta revogar o token no Google (best-effort)
 * e remove o registro local. Sem a caixa, a recuperação de senha volta a
 * depender apenas do SMTP.
 */
export async function disconnectGmailAction(): Promise<void> {
  const session = await requirePlatformAdmin();
  const mailboxes = await db.gmailMailbox.findMany({
    select: { id: true, email: true, encryptedRefreshToken: true },
  });

  let revoked = 0;
  for (const mailbox of mailboxes) {
    try {
      const token = decryptGmailToken(mailbox.encryptedRefreshToken, mailbox.email);
      const response = await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (response.ok) revoked += 1;
      else console.warn("[gmail/disconnect] revogação recusada", response.status);
    } catch (error) {
      // Token ilegível ou Google indisponível: remove o registro local mesmo assim.
      console.error("[gmail/disconnect] falha ao revogar token", error instanceof Error ? error.message : "erro");
    }
  }

  const deleted = await db.gmailMailbox.deleteMany({});
  await audit({
    actorUserId: session.user.id,
    action: "gmail.mailbox_disconnected",
    entity: "GmailMailbox",
    metadata: { removed: deleted.count, revoked },
  });

  redirect("/admin/email?gmail=disconnected");
}
