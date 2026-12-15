import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { encryptGmailToken } from "@/lib/services/gmail-crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATE_COOKIE = "manageone_gmail_oauth_state";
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

  const response = (path: string, status = 303) => {
    const result = NextResponse.redirect(new URL(path, request.url), status);
    result.cookies.delete(STATE_COOKIE);
    return result;
  };

  if (oauthError) return response("/admin?gmail=oauth_cancelled");
  if (!state || !expectedState || state.length > 256 || state !== expectedState || !code) {
    return response("/admin?gmail=oauth_invalid_state");
  }

  const clientId = process.env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GMAIL_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) {
    return response("/admin?gmail=oauth_not_configured");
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
      }),
      cache: "no-store",
    });
    const tokens = (await tokenResponse.json()) as TokenResponse;
    if (!tokenResponse.ok || !tokens.refresh_token || !tokens.access_token) {
      console.error("[gmail/oauth] troca de código recusada", tokens.error ?? tokenResponse.status);
      return response("/admin?gmail=oauth_exchange_failed");
    }

    const profileResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
      cache: "no-store",
    });
    if (!profileResponse.ok) {
      console.error("[gmail/oauth] não foi possível validar o perfil", profileResponse.status);
      return response("/admin?gmail=profile_failed");
    }
    const profile = (await profileResponse.json()) as { emailAddress?: string };
    const email = profile.emailAddress?.trim().toLowerCase();
    if (!email || !email.includes("@")) return response("/admin?gmail=profile_invalid");

    const grantedScopes = (tokens.scope ?? "").split(" ").filter(Boolean);
    if (!GMAIL_SCOPES.every((scope) => grantedScopes.includes(scope))) return response("/admin?gmail=scope_missing");

    const encryptedRefreshToken = encryptGmailToken(tokens.refresh_token);
    await db.gmailMailbox.upsert({
      where: { email },
      create: { email, encryptedRefreshToken, scopes: grantedScopes },
      update: { encryptedRefreshToken, scopes: grantedScopes, connectedAt: new Date() },
    });

    return response("/admin?gmail=connected");
  } catch (error) {
    console.error("[gmail/oauth] falha no callback", error instanceof Error ? error.message : "erro");
    return response("/admin?gmail=oauth_failed");
  }
}
