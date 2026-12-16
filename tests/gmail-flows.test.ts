import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

/**
 * Fluxos Gmail com rede e banco simulados (nenhuma chamada real ao Google).
 * Cobre: caixa desconectada, escopo ausente, invalid_grant, 401/403/5xx,
 * classificação de mensagens e envio do link de redefinição escapado.
 */

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@/lib/db", () => ({
  db: { gmailMailbox: { findFirst: mocks.findFirst } },
}));

import { encryptGmailToken } from "@/lib/services/gmail-crypto";
import { getPlatformGmailInbox } from "@/lib/services/gmail-inbox";
import {
  isPlatformGmailSenderAvailable,
  sendPlatformGmailPasswordResetEmail,
} from "@/lib/services/gmail-mailer";

const READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const REFRESH_TOKEN = "refresh-token-de-teste";
const ACCESS_TOKEN = "access-token-123";

const envBackup = {
  key: process.env.GMAIL_TOKEN_ENCRYPTION_KEY,
  id: process.env.GMAIL_CLIENT_ID,
  secret: process.env.GMAIL_CLIENT_SECRET,
};

const fetchMock = vi.fn();
const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mailbox(overrides: Record<string, unknown> = {}) {
  return {
    email: "caixa@example.com",
    encryptedRefreshToken: encryptGmailToken(REFRESH_TOKEN, "caixa@example.com"),
    connectedAt: new Date("2026-12-01T10:00:00.000Z"),
    scopes: [READONLY_SCOPE, SEND_SCOPE],
    ...overrides,
  };
}

function urlOf(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}

function loggedText(): string {
  return consoleError.mock.calls
    .flat()
    .map((value) => (typeof value === "string" ? value : value instanceof Error ? value.message : JSON.stringify(value)))
    .join(" ");
}

beforeAll(() => {
  process.env.GMAIL_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.GMAIL_CLIENT_ID = "client-id-teste";
  process.env.GMAIL_CLIENT_SECRET = "client-secret-teste";
  vi.stubGlobal("fetch", fetchMock);
});

afterAll(() => {
  vi.unstubAllGlobals();
  consoleError.mockRestore();
  for (const [name, value] of [
    ["GMAIL_TOKEN_ENCRYPTION_KEY", envBackup.key],
    ["GMAIL_CLIENT_ID", envBackup.id],
    ["GMAIL_CLIENT_SECRET", envBackup.secret],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

beforeEach(() => {
  mocks.findFirst.mockReset();
  fetchMock.mockReset();
  consoleError.mockClear();
});

afterEach(() => {
  expect(loggedText()).not.toContain(REFRESH_TOKEN);
  expect(loggedText()).not.toContain(ACCESS_TOKEN);
});

describe("caixa Gmail da plataforma (leitura)", () => {
  it("sem caixa conectada não chama o Google", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(getPlatformGmailInbox()).resolves.toEqual({ status: "disconnected" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exige o escopo gmail.readonly para listar mensagens", async () => {
    mocks.findFirst.mockResolvedValue(mailbox({ scopes: [SEND_SCOPE] }));
    const result = await getPlatformGmailInbox();
    expect(result.status).toBe("reconnect");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("invalid_grant no refresh token pede reconexão", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "invalid_grant" }, 400));

    const result = await getPlatformGmailInbox();

    expect(result.status).toBe("reconnect");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = init.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe(REFRESH_TOKEN);
    expect(body.get("client_id")).toBe("client-id-teste");
    expect(urlOf(fetchMock.mock.calls[0][0] as string)).toBe("https://oauth2.googleapis.com/token");
  });

  it("401 ao listar mensagens pede reconexão", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: ACCESS_TOKEN }))
      .mockResolvedValueOnce(jsonResponse({}, 401));

    const result = await getPlatformGmailInbox();
    expect(result.status).toBe("reconnect");
  });

  it("403 vira erro de permissão com orientação ao administrador", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: ACCESS_TOKEN }))
      .mockResolvedValueOnce(jsonResponse({}, 403));

    const result = await getPlatformGmailInbox();

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.message).toMatch(/Google negou a leitura/);
      expect(result.message).toMatch(/Gmail API/);
    }
  });

  it("falha 5xx vira erro genérico e não registra token nem segredo", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: ACCESS_TOKEN }))
      .mockResolvedValueOnce(jsonResponse({}, 500));

    const result = await getPlatformGmailInbox();

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.message).toBe("Não foi possível carregar as mensagens agora. Tente novamente em instantes.");
    }
    expect(consoleError).toHaveBeenCalled();
    expect(loggedText()).not.toContain("client-secret-teste");
  });

  it("sem credenciais OAuth do Gmail, retorna erro sem chamar o Google", async () => {
    const savedId = process.env.GMAIL_CLIENT_ID;
    const savedSecret = process.env.GMAIL_CLIENT_SECRET;
    delete process.env.GMAIL_CLIENT_ID;
    delete process.env.GMAIL_CLIENT_SECRET;
    try {
      mocks.findFirst.mockResolvedValue(mailbox());
      const result = await getPlatformGmailInbox();
      expect(result.status).toBe("error");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      process.env.GMAIL_CLIENT_ID = savedId;
      process.env.GMAIL_CLIENT_SECRET = savedSecret;
    }
  });

  it("lista metadados, classifica mensagens e limita o trecho sem baixar anexos/conteúdo", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    const receivedAt = "2026-12-14T12:00:00.000Z";

    fetchMock.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(urlOf(input));
      if (url.hostname === "oauth2.googleapis.com") {
        return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      }
      expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      if (url.pathname === "/gmail/v1/users/me/messages") {
        return jsonResponse({ messages: [{ id: "m1" }, { id: "m2" }] });
      }
      if (url.pathname.endsWith("/messages/m1")) {
        return jsonResponse({
          id: "m1",
          snippet: "Pagamento do PIX urgente\n    hoje",
          internalDate: String(Date.parse(receivedAt)),
          payload: {
            headers: [
              { name: "From", value: "Cliente <cliente@example.com>" },
              { name: "Subject", value: "Fatura e pagamento urgente" },
              { name: "Date", value: "Mon, 14 Dec 2026 12:00:00 +0000" },
            ],
          },
        });
      }
      if (url.pathname.endsWith("/messages/m2")) {
        return jsonResponse({
          id: "m2",
          snippet: "Podemos conversar sobre uma parceria?",
          internalDate: "nao-e-numero",
          payload: {
            headers: [
              { name: "from", value: "Parceiro <parceiro@example.com>" },
              { name: "subject", value: "Proposta comercial" },
            ],
          },
        });
      }
      throw new Error(`URL inesperada no teste: ${url.toString()}`);
    });

    const result = await getPlatformGmailInbox();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.email).toBe("caixa@example.com");
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]).toMatchObject({
      id: "m1",
      from: "Cliente <cliente@example.com>",
      subject: "Fatura e pagamento urgente",
      snippet: "Pagamento do PIX urgente hoje",
      category: "Financeiro",
      priority: "Alta",
    });
    expect(result.messages[0].receivedAt?.toISOString()).toBe(receivedAt);
    expect(result.messages[1]).toMatchObject({
      id: "m2",
      subject: "Proposta comercial",
      category: "Parcerias",
      priority: "Normal",
      receivedAt: null,
    });

    const listCall = fetchMock.mock.calls.find(([input]) => urlOf(input as string).includes("/messages?"));
    expect(listCall).toBeTruthy();
    const listUrl = new URL(urlOf(listCall![0] as string));
    expect(listUrl.searchParams.get("labelIds")).toBe("INBOX");
    expect(listUrl.searchParams.get("q")).toBe("newer_than:30d");
    expect(listUrl.searchParams.get("maxResults")).toBe("12");

    const detailCall = fetchMock.mock.calls.find(([input]) => urlOf(input as string).includes("/messages/m1"));
    const detailUrl = new URL(urlOf(detailCall![0] as string));
    expect(detailUrl.searchParams.get("format")).toBe("metadata");
    expect(detailUrl.searchParams.getAll("metadataHeaders")).toEqual(["From", "Subject", "Date"]);
    // A listagem nunca baixa o corpo completo da mensagem.
    expect(fetchMock.mock.calls.some(([input]) => urlOf(input as string).includes("format=full"))).toBe(false);
  });
});

describe("caixa Gmail da plataforma (envio de redefinição)", () => {
  it("só considera a caixa disponível para envio com o escopo gmail.send", async () => {
    mocks.findFirst.mockResolvedValue({ scopes: [SEND_SCOPE] });
    await expect(isPlatformGmailSenderAvailable()).resolves.toBe(true);

    mocks.findFirst.mockResolvedValue({ scopes: [READONLY_SCOPE] });
    await expect(isPlatformGmailSenderAvailable()).resolves.toBe(false);

    mocks.findFirst.mockResolvedValue(null);
    await expect(isPlatformGmailSenderAvailable()).resolves.toBe(false);

    mocks.findFirst.mockRejectedValue(new Error("banco indisponível"));
    await expect(isPlatformGmailSenderAvailable()).resolves.toBe(false);
  });

  it("sem caixa ou sem escopo de envio, recusa antes de chamar o Google", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(
      sendPlatformGmailPasswordResetEmail({ to: "usuario@example.com", name: "Ana", link: "https://app.example.com/r" }),
    ).rejects.toThrow(/não autorizou o envio/);

    mocks.findFirst.mockResolvedValue(mailbox({ scopes: [READONLY_SCOPE] }));
    await expect(
      sendPlatformGmailPasswordResetEmail({ to: "usuario@example.com", name: "Ana", link: "https://app.example.com/r" }),
    ).rejects.toThrow(/não autorizou o envio/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envia o link com HTML escapado, remetente da caixa e assunto codificado", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: ACCESS_TOKEN }))
      .mockResolvedValueOnce(jsonResponse({ id: "gmail_msg_1" }));

    const link = "https://app.example.com/redefinir-senha?token=abc&x=1";
    const name = '<b>Ana</b> & "Cia"';
    await sendPlatformGmailPasswordResetEmail({ to: "usuario@example.com", name, link });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [sendInput, sendInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(urlOf(sendInput)).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(sendInit.method).toBe("POST");
    expect((sendInit.headers as Record<string, string>).authorization).toBe(`Bearer ${ACCESS_TOKEN}`);

    const { raw } = JSON.parse(String(sendInit.body)) as { raw: string };
    expect(raw).not.toMatch(/[+/=]/);
    const rawMime = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    expect(rawMime).toContain("To: usuario@example.com");
    expect(rawMime).toContain("From: caixa@example.com");

    const subjectMatch = rawMime.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/);
    expect(subjectMatch).not.toBeNull();
    const subject = Buffer.from(subjectMatch![1], "base64").toString("utf8");
    expect(subject).toContain("Redefinição de senha");
    expect(subject).toContain("ManageOne");

    const htmlMatch = rawMime.match(
      /--manageone-reset-boundary\r\nContent-Type: text\/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=]+)\r\n--manageone-reset-boundary--/,
    );
    expect(htmlMatch).not.toBeNull();
    const html = Buffer.from(htmlMatch![1], "base64").toString("utf8");
    expect(html).toContain("&lt;b&gt;Ana&lt;/b&gt; &amp; &quot;Cia&quot;");
    expect(html).toContain("https://app.example.com/redefinir-senha?token=abc&amp;x=1");
    expect(html).not.toContain("<b>Ana</b>");
  });

  it("falha ao renovar o token impede o envio", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "invalid_grant" }, 401));

    await expect(
      sendPlatformGmailPasswordResetEmail({ to: "usuario@example.com", name: "Ana", link: "https://app.example.com/r" }),
    ).rejects.toThrow(/Não foi possível renovar a autorização Gmail/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("recusa do Gmail no envio vira erro claro e não expõe tokens no log", async () => {
    mocks.findFirst.mockResolvedValue(mailbox());
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: ACCESS_TOKEN }))
      .mockResolvedValueOnce(new Response("falha interna", { status: 500 }));

    await expect(
      sendPlatformGmailPasswordResetEmail({ to: "usuario@example.com", name: "Ana", link: "https://app.example.com/r" }),
    ).rejects.toThrow(/não aceitou o envio/);
    expect(consoleError).toHaveBeenCalled();
    expect(loggedText()).not.toContain("refresh-token-de-teste");
    expect(loggedText()).not.toContain(ACCESS_TOKEN);
  });
});
