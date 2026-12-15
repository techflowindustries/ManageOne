import "server-only";

import { db } from "@/lib/db";
import { decryptGmailToken } from "@/lib/services/gmail-crypto";

type GoogleTokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
};

type GmailHeader = { name?: string; value?: string };
type GmailMessageResponse = {
  id?: string;
  threadId?: string;
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: GmailHeader[] };
};

export type PlatformGmailMessage = {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: Date | null;
  category: "Financeiro" | "Clientes" | "Suporte" | "Parcerias" | "Outros";
  priority: "Alta" | "Normal";
};

export type PlatformGmailInbox =
  | { status: "disconnected" }
  | { status: "reconnect"; email: string; connectedAt: Date }
  | { status: "error"; email: string; connectedAt: Date; message: string }
  | { status: "ok"; email: string; connectedAt: Date; messages: PlatformGmailMessage[] };

function classifyMessage(subject: string, snippet: string, from: string): Pick<PlatformGmailMessage, "category" | "priority"> {
  const text = `${subject} ${snippet} ${from}`.toLocaleLowerCase("pt-BR");
  let category: PlatformGmailMessage["category"] = "Outros";
  if (/pagamento|pix|boleto|fatura|nota fiscal|cobrança|cobranca|financeir|mercado pago/.test(text)) category = "Financeiro";
  else if (/suporte|erro|problema|ajuda|reclama|bug|não consigo|nao consigo/.test(text)) category = "Suporte";
  else if (/cliente|orçamento|orcamento|pedido|agendamento|serviço|servico/.test(text)) category = "Clientes";
  else if (/parceria|proposta comercial|fornecedor|divulgação|divulgacao/.test(text)) category = "Parcerias";

  const priority: PlatformGmailMessage["priority"] =
    /urgente|imediatamente|prazo hoje|vencido|bloqueado|fraude|não reconheço|nao reconheco/.test(text)
      ? "Alta"
      : "Normal";
  return { category, priority };
}

function headerValue(headers: GmailHeader[] | undefined, name: string): string {
  return headers?.find((header) => header.name?.toLowerCase() === name.toLowerCase())?.value?.trim() ?? "";
}

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  const clientId = process.env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error("OAuth Gmail não configurado neste ambiente.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });

  const payload = (await response.json().catch(() => ({}))) as GoogleTokenResponse;
  if (response.status === 400 || response.status === 401 || payload.error === "invalid_grant") return null;
  if (!response.ok || !payload.access_token) throw new Error("Não foi possível renovar o acesso ao Gmail.");
  return payload.access_token;
}

async function gmailFetch<T>(url: string, accessToken: string): Promise<T> {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 401) throw new Error("GMAIL_RECONNECT_REQUIRED");
  if (response.status === 403) throw new Error("GMAIL_PERMISSION_DENIED");
  if (!response.ok) throw new Error("GMAIL_PROVIDER_ERROR");
  return (await response.json()) as T;
}

/** Busca apenas metadados e snippets; não baixa anexos nem grava o conteúdo dos e-mails. */
export async function getPlatformGmailInbox(): Promise<PlatformGmailInbox> {
  const mailbox = await db.gmailMailbox.findFirst({
    select: { email: true, encryptedRefreshToken: true, connectedAt: true, scopes: true },
  });
  if (!mailbox) return { status: "disconnected" };

  if (!mailbox.scopes.includes("https://www.googleapis.com/auth/gmail.readonly")) {
    return { status: "reconnect", email: mailbox.email, connectedAt: mailbox.connectedAt };
  }

  try {
    const refreshToken = decryptGmailToken(mailbox.encryptedRefreshToken);
    const accessToken = await refreshAccessToken(refreshToken);
    if (!accessToken) return { status: "reconnect", email: mailbox.email, connectedAt: mailbox.connectedAt };

    const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    listUrl.searchParams.set("labelIds", "INBOX");
    listUrl.searchParams.set("q", "newer_than:30d");
    listUrl.searchParams.set("maxResults", "12");

    const list = await gmailFetch<{ messages?: { id: string }[] }>(listUrl.toString(), accessToken);
    const ids = (list.messages ?? []).slice(0, 12).map((message) => message.id).filter(Boolean);
    const messages = await Promise.all(
      ids.map(async (id): Promise<PlatformGmailMessage | null> => {
        const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`);
        url.searchParams.set("format", "metadata");
        for (const header of ["From", "Subject", "Date"]) url.searchParams.append("metadataHeaders", header);
        const item = await gmailFetch<GmailMessageResponse>(url.toString(), accessToken);
        if (!item.id) return null;
        const from = headerValue(item.payload?.headers, "From") || "Remetente desconhecido";
        const subject = headerValue(item.payload?.headers, "Subject") || "(Sem assunto)";
        const snippet = (item.snippet ?? "").replace(/\\s+/g, " ").slice(0, 280);
        const classification = classifyMessage(subject, snippet, from);
        const timestamp = item.internalDate ? Number(item.internalDate) : Number.NaN;
        return {
          id: item.id,
          from: from.slice(0, 180),
          subject: subject.slice(0, 240),
          snippet,
          receivedAt: Number.isFinite(timestamp) ? new Date(timestamp) : null,
          ...classification,
        };
      }),
    );

    return {
      status: "ok",
      email: mailbox.email,
      connectedAt: mailbox.connectedAt,
      messages: messages.filter((message): message is PlatformGmailMessage => message !== null),
    };
  } catch (error) {
    if (error instanceof Error && error.message === "GMAIL_RECONNECT_REQUIRED") {
      return { status: "reconnect", email: mailbox.email, connectedAt: mailbox.connectedAt };
    }
    const message =
      error instanceof Error && error.message === "GMAIL_PERMISSION_DENIED"
        ? "O Google negou a leitura. Confira se a Gmail API está ativa e se a permissão de leitura continua autorizada."
        : "Não foi possível carregar as mensagens agora. Tente novamente em instantes.";
    console.error("[gmail/inbox] falha ao consultar mensagens", error instanceof Error ? error.message : "erro");
    return { status: "error", email: mailbox.email, connectedAt: mailbox.connectedAt, message };
  }
}
