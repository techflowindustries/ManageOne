import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";

import {
  isWhatsAppEncryptionConfigured,
  isWhatsAppWebhookConfigured,
  resolveWhatsAppRuntimeConfig,
  WHATSAPP_GRAPH_DEFAULT_VERSION,
} from "@/lib/whatsapp/config";
import {
  decryptWhatsAppToken,
  encryptWhatsAppToken,
  hashWhatsAppVerifyToken,
  legacyHashWhatsAppVerifyToken,
  safeEqualHex,
} from "@/lib/whatsapp/crypto";
import { sendWhatsAppTextMessage, type WhatsAppFetchLike, type WhatsAppSendResponse } from "@/lib/whatsapp/graph";
import {
  matchWhatsAppAutomation,
  normalizeWhatsAppPhone,
  parseWhatsAppWebhook,
  truncatePreview,
  verifyWhatsAppSignature,
} from "@/lib/whatsapp/webhook";

const KEY = Buffer.alloc(32, 5).toString("base64");

function withEnv(env: Record<string, string>): NodeJS.ProcessEnv {
  return { ...env } as unknown as NodeJS.ProcessEnv;
}

describe("configuração do WhatsApp", () => {
  it("lê segredo, chave e versão do ambiente com fallback seguro", () => {
    const config = resolveWhatsAppRuntimeConfig(
      withEnv({
        WHATSAPP_APP_SECRET: "segredo",
        WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY,
        WHATSAPP_GRAPH_VERSION: "v22.0",
      }),
    );
    expect(config).toEqual({ appSecret: "segredo", tokenEncryptionKey: KEY, graphVersion: "v22.0" });

    const fallback = resolveWhatsAppRuntimeConfig(withEnv({ WHATSAPP_GRAPH_VERSION: "not-a-version" }));
    expect(fallback.graphVersion).toBe(WHATSAPP_GRAPH_DEFAULT_VERSION);
    expect(fallback.appSecret).toBe("");
  });

  it("fica desligado (fail-closed) sem segredo ou com chave inválida", () => {
    expect(isWhatsAppWebhookConfigured(withEnv({}))).toBe(false);
    expect(isWhatsAppWebhookConfigured(withEnv({ WHATSAPP_APP_SECRET: "x" }))).toBe(true);
    expect(isWhatsAppEncryptionConfigured(withEnv({}))).toBe(false);
    expect(isWhatsAppEncryptionConfigured(withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: "curta" }))).toBe(false);
    expect(isWhatsAppEncryptionConfigured(withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY }))).toBe(true);
  });
});

describe("assinatura do webhook (x-hub-signature-256)", () => {
  const secret = "app-secret-teste";
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const valid = `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

  it("aceita a assinatura HMAC-SHA256 correta", () => {
    expect(verifyWhatsAppSignature(body, valid, secret)).toBe(true);
    expect(verifyWhatsAppSignature(body, valid.toUpperCase().replace("SHA256=", "sha256="), secret)).toBe(true);
  });

  it("recusa assinatura ausente, errada, corpo alterado ou segredo vazio", () => {
    expect(verifyWhatsAppSignature(body, null, secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyWhatsAppSignature(`${body} `, valid, secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, valid, "")).toBe(false);
  });
});

describe("parsing do payload da Meta", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba_1",
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "123456789" },
              contacts: [{ wa_id: "5511999990000", profile: { name: "Ana" } }],
              messages: [
                { id: "wamid.1", from: "5511999990000", type: "text", text: { body: "Olá" }, timestamp: "1700000000" },
                { id: "wamid.2", from: "5511999990000", type: "image", image: { caption: "Foto" } },
                { id: "wamid.3", from: "5511999990000", type: "audio", audio: {} },
                { from: "5511999990000", type: "text", text: { body: "sem id" } },
              ],
              statuses: [
                { id: "wamid.out.1", status: "delivered" },
                { id: "wamid.out.2", status: "read" },
                { id: "wamid.out.3", status: "failed", errors: [{ code: 131047 }] },
                { id: "wamid.out.4", status: "sent" },
              ],
            },
          },
          {
            field: "account_update",
            value: { metadata: { phone_number_id: "999" }, messages: [{ id: "x", from: "5511988887777" }] },
          },
        ],
      },
    ],
  };

  it("extrai mensagens, contatos e status relevantes ignorando eventos não tratados", () => {
    const events = parseWhatsAppWebhook(payload);
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event.phoneNumberId).toBe("123456789");
    expect(event.messages).toHaveLength(3);
    expect(event.messages[0]).toMatchObject({
      waMessageId: "wamid.1",
      from: "5511999990000",
      profileName: "Ana",
      type: "text",
      body: "Olá",
    });
    expect(event.messages[1].body).toBe("Foto");
    expect(event.messages[2].body).toBe("[áudio recebido]");
    expect(event.statuses).toEqual([
      { waMessageId: "wamid.out.1", status: "ENTREGUE", errorCode: null },
      { waMessageId: "wamid.out.2", status: "LIDA", errorCode: null },
      { waMessageId: "wamid.out.3", status: "FALHA", errorCode: "131047" },
    ]);
  });

  it("trata payloads malformados ou desconhecidos sem lançar exceção", () => {
    expect(parseWhatsAppWebhook(null)).toEqual([]);
    expect(parseWhatsAppWebhook("texto")).toEqual([]);
    expect(parseWhatsAppWebhook({ ...payload, object: "page" })).toEqual([]);
    expect(parseWhatsAppWebhook({ ...payload, object: undefined })).toEqual([]);
    expect(parseWhatsAppWebhook({ entry: "não é lista" })).toEqual([]);
    expect(parseWhatsAppWebhook({ entry: [{ changes: [{ value: {} }] }] })).toEqual([]);
    expect(parseWhatsAppWebhook({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, messages: [], statuses: [] } }] }] })).toEqual([]);
  });

  it("normaliza telefone e encurta prévia da conversa", () => {
    expect(normalizeWhatsAppPhone("+55 (11) 99999-0000")).toBe("5511999990000");
    expect(normalizeWhatsAppPhone("123")).toBeNull();
    expect(normalizeWhatsAppPhone("abcdefghij")).toBeNull();
    expect(truncatePreview("  linha 1\nlinha 2  ")).toBe("linha 1 linha 2");
    expect(truncatePreview("a".repeat(200), 20)).toHaveLength(20);
    expect(truncatePreview("a".repeat(200), 20).endsWith("…")).toBe(true);
  });
});

describe("automação comercial", () => {
  const base = [
    { id: "first", trigger: "PRIMEIRA_MENSAGEM" as const, keywords: [], replyText: "Bem-vindo!", active: true },
    { id: "kw-price", trigger: "PALAVRA_CHAVE" as const, keywords: ["Preço", "orçamento"], replyText: "Tabela", active: true },
    { id: "off", trigger: "PALAVRA_CHAVE" as const, keywords: ["pausada"], replyText: "Não deve casar", active: false },
  ];

  it("dá prioridade à palavra-chave, ignorando acentos e maiúsculas", () => {
    const match = matchWhatsAppAutomation(base, "Quero um ORCAMENTO agora", true);
    expect(match?.id).toBe("kw-price");
  });

  it("usa a automação de primeira mensagem quando nenhuma palavra-chave casa", () => {
    expect(matchWhatsAppAutomation(base, "Olá", true)?.id).toBe("first");
    expect(matchWhatsAppAutomation(base, "Olá", false)).toBeNull();
  });

  it("ignora automações pausadas e palavras-chave vazias", () => {
    expect(matchWhatsAppAutomation(base, "está pausada", false)).toBeNull();
    const empty = [{ id: "e", trigger: "PALAVRA_CHAVE" as const, keywords: ["", "  "], replyText: "x", active: true }];
    expect(matchWhatsAppAutomation(empty, "qualquer texto", false)).toBeNull();
  });
});

describe("criptografia do token e verify token", () => {
  it("cifra e decifra com AAD (Phone Number ID) e recusa AAD/chave errados", () => {
    const env = withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY });
    const token = "EAAGtoken-secreto-da-meta";
    const encrypted = encryptWhatsAppToken(token, "phone_123", env);
    expect(encrypted.startsWith("wa1.")).toBe(true);
    expect(encrypted).not.toContain(token);
    expect(decryptWhatsAppToken(encrypted, "phone_123", env)).toBe(token);

    expect(() => decryptWhatsAppToken(encrypted, "phone_outro", env)).toThrow();
    const otherKey = withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64") });
    expect(() => decryptWhatsAppToken(encrypted, "phone_123", otherKey)).toThrow();
    expect(() => decryptWhatsAppToken("texto-puro", "phone_123", env)).toThrow();
    const tampered = `wa1.${encrypted[4] === "A" ? "B" : "A"}${encrypted.slice(5)}`;
    expect(() => decryptWhatsAppToken(tampered, "phone_123", env)).toThrow();
  });

  it("exige chave de 32 bytes e AAD não vazio", () => {
    expect(() => encryptWhatsAppToken("token", "phone_1", withEnv({}))).toThrow(/ausente/);
    expect(() => encryptWhatsAppToken("token", "phone_1", withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: "curta" }))).toThrow(/32 bytes/);
    expect(() => encryptWhatsAppToken("token", "", withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY }))).toThrow();
  });

  it("gera HMAC-SHA256 determinístico do verify token com pepper de ambiente e compara em tempo constante", () => {
    const env = withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY });
    const hash = hashWhatsAppVerifyToken("verify-secreto", env);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashWhatsAppVerifyToken("verify-secreto", env)).toBe(hash);
    expect(hash).not.toBe(legacyHashWhatsAppVerifyToken("verify-secreto"));
    expect(legacyHashWhatsAppVerifyToken("verify-secreto")).toMatch(/^[0-9a-f]{64}$/);

    const otherKey = withEnv({ WHATSAPP_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 6).toString("base64") });
    expect(hashWhatsAppVerifyToken("verify-secreto", otherKey)).not.toBe(hash);
    expect(() => hashWhatsAppVerifyToken("verify-secreto", withEnv({}))).toThrow(/ausente/);

    expect(safeEqualHex(hash, hash)).toBe(true);
    expect(safeEqualHex(hash, hashWhatsAppVerifyToken("outro", env))).toBe(false);
    expect(safeEqualHex("", "")).toBe(false);
  });
});

describe("envio via Graph API", () => {
  function fakeFetch(response: WhatsAppSendResponse | Error) {
    const calls: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> = [];
    const fetchImpl: WhatsAppFetchLike = async (url, init) => {
      calls.push({ url, init });
      if (response instanceof Error) throw response;
      return response;
    };
    return { fetchImpl, calls };
  }

  it("envia texto no endpoint correto com Bearer e payload da Meta", async () => {
    const { fetchImpl, calls } = fakeFetch({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: "wamid.out.99" }] }),
    });
    const result = await sendWhatsAppTextMessage({
      phoneNumberId: "123456789",
      accessToken: "EAAGtoken",
      to: "5511999990000",
      text: "Olá!",
      graphVersion: "v21.0",
      fetchImpl,
    });
    expect(result).toEqual({ ok: true, waMessageId: "wamid.out.99" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://graph.facebook.com/v21.0/123456789/messages");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.authorization).toBe("Bearer EAAGtoken");
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      messaging_product: "whatsapp",
      to: "5511999990000",
      type: "text",
      text: { body: "Olá!" },
    });
  });

  it("devolve código de erro da Meta sem expor o token", async () => {
    const { fetchImpl } = fakeFetch({
      ok: false,
      status: 400,
      json: async () => ({ error: { code: 131047, message: "Token EAAGtoken inválido" } }),
    });
    const result = await sendWhatsAppTextMessage({
      phoneNumberId: "123",
      accessToken: "EAAGtoken",
      to: "5511999990000",
      text: "Oi",
      fetchImpl,
    });
    expect(result).toEqual({ ok: false, errorCode: "131047" });
    expect(JSON.stringify(result)).not.toContain("EAAGtoken");
  });

  it("usa http_<status> quando não há código e network_error/timeout em falhas de rede", async () => {
    const http = await sendWhatsAppTextMessage({
      phoneNumberId: "123",
      accessToken: "tok",
      to: "5511999990000",
      text: "Oi",
      fetchImpl: fakeFetch({ ok: false, status: 401, json: async () => null }).fetchImpl,
    });
    expect(http).toEqual({ ok: false, errorCode: "http_401" });

    const network = await sendWhatsAppTextMessage({
      phoneNumberId: "123",
      accessToken: "tok",
      to: "5511999990000",
      text: "Oi",
      fetchImpl: fakeFetch(new Error("ECONNRESET")).fetchImpl,
    });
    expect(network).toEqual({ ok: false, errorCode: "network_error" });

    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const timeout = await sendWhatsAppTextMessage({
      phoneNumberId: "123",
      accessToken: "tok",
      to: "5511999990000",
      text: "Oi",
      fetchImpl: fakeFetch(abortError).fetchImpl,
    });
    expect(timeout).toEqual({ ok: false, errorCode: "timeout" });
  });

  it("recusa parâmetros incompletos sem chamar a rede", async () => {
    const { fetchImpl, calls } = fakeFetch({ ok: true, status: 200, json: async () => ({}) });
    expect(await sendWhatsAppTextMessage({ phoneNumberId: "", accessToken: "t", to: "1", text: "x", fetchImpl })).toEqual({
      ok: false,
      errorCode: "invalid_request",
    });
    expect(await sendWhatsAppTextMessage({ phoneNumberId: "1", accessToken: "t", to: "1", text: "   ", fetchImpl })).toEqual({
      ok: false,
      errorCode: "invalid_request",
    });
    expect(calls).toHaveLength(0);
  });
});
