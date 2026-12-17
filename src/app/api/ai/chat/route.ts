import { z } from "zod";
import { intelligenceCore, PLANNED_AGENT_DOMAINS, type AgentDomain } from "@/lib/ai/core";
import { SPECIALIZED_AGENT_IDS, type SpecializedAgentId } from "@/lib/ai/agents/types";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const ALLOWED_DOMAINS = ["geral", ...PLANNED_AGENT_DOMAINS] as const;

const chatRequestSchema = z.strictObject({
  message: z.string().trim().min(2).max(2000),
  conversationId: z.string().trim().min(1).max(120).optional(),
  newConversation: z.boolean().optional(),
  domain: z.enum(ALLOWED_DOMAINS).optional(),
  agentId: z.enum(SPECIALIZED_AGENT_IDS).optional(),
});

function mapErrorStatus(code: string): number {
  switch (code) {
    case "INVALID_INPUT":
      return 400;
    case "UNAUTHENTICATED":
      return 401;
    case "FORBIDDEN":
    case "POLICY_BLOCKED":
      return 403;
    case "CONVERSATION_NOT_FOUND":
      return 404;
    case "RATE_LIMITED":
    case "QUOTA_EXCEEDED":
    case "PROVIDER_RATE_LIMITED":
      return 429;
    case "PROVIDER_TIMEOUT":
      return 504;
    case "NO_AGENT_AVAILABLE":
      return 403;
    case "NOT_CONFIGURED":
    case "PROVIDER_UNAVAILABLE":
      return 503;
    default:
      return 502;
  }
}

export async function POST(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." },
      400,
    );
  }

  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Parâmetros inválidos para envio da mensagem." },
      400,
    );
  }

  const result = await intelligenceCore.process({
    ctx: auth.data.ctx,
    message: parsed.data.message,
    conversationId: parsed.data.conversationId ?? null,
    newConversation: parsed.data.newConversation ?? false,
    requestedDomain: parsed.data.domain as AgentDomain | undefined,
    agentId: (parsed.data.agentId as SpecializedAgentId | undefined) ?? null,
  });

  if (!result.ok) {
    return jsonNoStore(result, mapErrorStatus(result.code));
  }

  return jsonNoStore(result, 200);
}
