import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { encryptGmailToken } from "@/lib/services/gmail-crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATE_COOKIE = "manageone_gmail_oauth_state";
const VERIFIER_COOKIE = "manageone_gmail_oauth_verifier";
const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"];

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  error?: string;
};

export async function GET(request: NextRequest) {
  await requirePlatformAdmin();

  const state = request.nextUrl.searchParams.get("state");
  const code = request.nextUrl.searchParams.get("code");
  const oauthError = request.nextUrl.searchParams.get("error");
  const expectedState = request.cookies.get(STATE_COOKIE)?.value;
  const verifier = request.cookies.get(VERIFIER_COOKIE)?.value;

  const response = (path: string, status = 303) => {
    const result = NextResponse.redirect(new URL(path, request.url), status);
    result.cookies.delete(STATE_COOKIE);
    result.cookies.delete(VERIFIER_COOKIE);
    return result;
  };

  // O `state` é conferido ANTES de qualquer outro ramo, inclusive o de erro
  // enviado pelo Google: sem isso, um link forjado poderia cancelar um fluxo
  // de conexão em andamento sem conhecer o cookie httpOnly.
  if (!state || !expectedState || state.length > 256 || state !== expectedState) {
    return response("/admin/email?gmail=oauth_invalid_state");
  }
  if (oauthError) return response("/admin/email?gmail=oauth_cancelled");
  if (!code || !verifier || verifier.length > 256) return response("/admin/email?gmail=oauth_invalid_state");

  const clientId = process.env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GMAIL_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) {
    return response("/admin/email?gmail=oauth_not_configured");
  }

  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
      cache: "no-store",
    });
    const tokens = (await tokenResponse.json()) as TokenResponse;
    if (!tokenResponse.ok || !tokens.refresh_token || !tokens.access_token) {
      console.error("[gmail/oauth] troca de código recusada", tokens.error ?? tokenResponse.status);
      return response("/admin/email?gmail=oauth_exchange_failed");
    }

    const profileResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
      cache: "no-store",
    });
    if (!profileResponse.ok) {
      console.error("[gmail/oauth] não foi possível validar o perfil", profileResponse.status);
      return response("/admin/email?gmail=profile_failed");
    }
    const profile = (await profileResponse.json()) as { emailAddress?: string };
    const email = profile.emailAddress?.trim().toLowerCase();
    if (!email || !email.includes("@")) return response("/admin/email?gmail=profile_invalid");

    const grantedScopes = (tokens.scope ?? "").split(" ").filter(Boolean);
    if (!GMAIL_SCOPES.every((scope) => grantedScopes.includes(scope))) return response("/admin/email?gmail=scope_missing");

    // O e-mail da caixa entra como AAD: o token cifrado só abre naquela linha.
    const encryptedRefreshToken = encryptGmailToken(tokens.refresh_token, email);
    // A plataforma tem UMA caixa central. Conectar outra conta substitui a
    // anterior (em vez de deixar a caixa antiga ativa para leitura e para o
    // envio de links de redefinição de senha).
    const connectedAt = new Date();
    await db.$transaction(async (tx) => {
      await tx.gmailMailbox.deleteMany({ where: { email: { not: email } } });
      await tx.gmailMailbox.upsert({
        where: { email },
        create: { email, encryptedRefreshToken, scopes: grantedScopes, connectedAt },
        update: { encryptedRefreshToken, scopes: grantedScopes, connectedAt },
      });
    });

    return response("/admin/email?gmail=connected");
  } catch (error) {
    console.error("[gmail/oauth] falha no callback", error instanceof Error ? error.message : "erro");
    return response("/admin/email?gmail=oauth_failed");
  }
}
