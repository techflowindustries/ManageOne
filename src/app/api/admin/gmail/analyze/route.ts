import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { analyzePlatformGmailMessage } from "@/lib/services/gmail-inbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  await requirePlatformAdmin();

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Solicitação inválida." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || !("messageId" in body) || typeof body.messageId !== "string" || body.messageId.length < 1 || body.messageId.length > 200) {
    return NextResponse.json({ error: "Identificador da mensagem inválido." }, { status: 400 });
  }

  try {
    const analysis = await analyzePlatformGmailMessage(body.messageId);
    return NextResponse.json({ analysis }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Não foi possível analisar a mensagem.";
    return NextResponse.json({ error: message }, { status: 422, headers: { "Cache-Control": "no-store" } });
  }
}
