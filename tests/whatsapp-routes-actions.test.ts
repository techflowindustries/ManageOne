import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";

/**
 * Etapa 6 — rota de webhook e actions da tela /whatsapp.
 *
 * Sessão = Empresa A. O banco simulado é estrito: registros da Empresa B não
 * são encontrados quando a consulta usa o companyId da sessão.
 */

const mocks = vi.hoisted(() => ({
  db: {
    whatsAppAccount: { findFirst: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    whatsAppConversation: { findFirst: vi.fn(), updateMany: vi.fn() },
    whatsAppAutomation: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
  audit: vi.fn(),
  requireModule: vi.fn(),
  revalidatePath: vi.fn(),
  sendManualWhatsAppMessage: vi.fn(),
  processWhatsAppWebhook: vi.fn(),
  consumeRateLimit: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/security/rate-limit", () => ({
  consumeRateLimit: (...args: unknown[]) => mocks.consumeRateLimit(...args),
}));
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => mocks.audit(...args) }));
vi.mock("@/lib/auth/guards", () => ({ requireModule: (...args: unknown[]) => mocks.requireModule(...args) }));
vi.mock("@/lib/auth/session", () => ({
  isManager: (role: string) => role === "PROPRIETARIO" || role === "ADMINISTRADOR",
}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => mocks.revalidatePath(...args) }));
vi.mock("@/lib/whatsapp/service", () => ({
  sendManualWhatsAppMessage: (...args: unknown[]) => mocks.sendManualWhatsAppMessage(...args),
  processWhatsAppWebhook: (...args: unknown[]) => mocks.processWhatsAppWebhook(...args),
}));

import {
  closeConversationAction,
  createWhatsAppAutomationAction,
  deleteWhatsAppAutomationAction,
  markConversationReadAction,
  reopenConversationAction,
  saveWhatsAppAccountAction,
  sendWhatsAppMessageAction,
  takeConversationAction,
  toggleWhatsAppAutomationAction,
} from "@/app/(app)/whatsapp/actions";
import { GET, POST } from "@/app/api/webhooks/whatsapp/route";
import { decryptWhatsAppToken, hashWhatsAppVerifyToken, legacyHashWhatsAppVerifyToken } from "@/lib/whatsapp/crypto";
import type { ActionState } from "@/lib/action-state";

const COMPANY_A = "company_a";
const USER_A = "user_a";
const KEY = Buffer.alloc(32, 3).toString("base64");

type Role = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";

function session(role: Role = "PROPRIETARIO", userId = USER_A) {
  return {
    sessionId: "sess_1",
    user: { id: userId, name: "Usuário", email: "u@example.test" },
    membership: {
      companyId: COMPANY_A,
      userId,
      role,
      moduleAccess: ["WHATSAPP"],
      company: { id: COMPANY_A, modules: [{ key: "WHATSAPP", enabled: true }] },
    },
    subscription: null,
  };
}

function formData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) fd.set(key, value);
  return fd;
}

const ORIGINAL_SECRET = process.env.WHATSAPP_APP_SECRET;
const ORIGINAL_KEY = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = KEY;
  delete process.env.WHATSAPP_APP_SECRET;
  mocks.requireModule.mockResolvedValue(session());
  mocks.db.whatsAppAccount.findUnique.mockResolvedValue(null);
  mocks.db.whatsAppAccount.findFirst.mockResolvedValue(null);
  mocks.db.whatsAppAccount.upsert.mockResolvedValue({ id: "acc_1" });
  mocks.db.whatsAppAccount.update.mockResolvedValue({ id: "acc_1" });
  mocks.db.whatsAppConversation.findFirst.mockResolvedValue(null);
  mocks.db.whatsAppConversation.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.whatsAppAutomation.create.mockResolvedValue({ id: "auto_1" });
  mocks.db.whatsAppAutomation.findFirst.mockResolvedValue(null);
  mocks.db.whatsAppAutomation.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.whatsAppAutomation.deleteMany.mockResolvedValue({ count: 1 });
  mocks.processWhatsAppWebhook.mockResolvedValue({ messages: 1, statuses: 0 });
  mocks.consumeRateLimit.mockResolvedValue({ ok: true, count: 1, limit: 300 });
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.WHATSAPP_APP_SECRET;
  else process.env.WHATSAPP_APP_SECRET = ORIGINAL_SECRET;
  if (ORIGINAL_KEY === undefined) delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  else process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = ORIGINAL_KEY;
});

describe("webhook — verificação GET", () => {
  const url = (params: string) => `https://app.example.test/api/webhooks/whatsapp?${params}`;

  it("recusa modo, verify token ou challenge inválidos", async () => {
    expect((await GET(new NextRequest(url("hub.mode=publish&hub.verify_token=t&hub.challenge=123")))).status).toBe(400);
    expect((await GET(new NextRequest(url("hub.mode=subscribe&hub.challenge=123")))).status).toBe(400);
    expect((await GET(new NextRequest(url("hub.mode=subscribe&hub.verify_token=t&hub.challenge=%3Cx%3E")))).status).toBe(400);
    expect(mocks.db.whatsAppAccount.findFirst).not.toHaveBeenCalled();
  });

  it("recusa verify token que não pertence a nenhuma empresa ativa", async () => {
    mocks.db.whatsAppAccount.findFirst.mockResolvedValue(null);
    const response = await GET(
      new NextRequest(url("hub.mode=subscribe&hub.verify_token=token-errado&hub.challenge=12345")),
    );
    expect(response.status).toBe(403);
    expect(mocks.db.whatsAppAccount.findFirst).toHaveBeenCalledWith({
      where: { verifyTokenHash: hashWhatsAppVerifyToken("token-errado"), active: true },
      select: { id: true },
    });
  });

  it("devolve o challenge em texto quando o verify token casa com o hash salvo", async () => {
    mocks.db.whatsAppAccount.findFirst.mockResolvedValue({ id: "acc_1" });
    const response = await GET(
      new NextRequest(url("hub.mode=subscribe&hub.verify_token=verify-secreto&hub.challenge=987654")),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("987654");
    expect(mocks.db.whatsAppAccount.findFirst).toHaveBeenCalledWith({
      where: { verifyTokenHash: hashWhatsAppVerifyToken("verify-secreto"), active: true },
      select: { id: true },
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("aceita hash legado sem pepper e atualiza para HMAC no primeiro GET válido", async () => {
    const legacyHash = legacyHashWhatsAppVerifyToken("verify-secreto");
    expect(legacyHash).not.toBe(hashWhatsAppVerifyToken("verify-secreto"));
    mocks.db.whatsAppAccount.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "acc_legacy" });

    const response = await GET(
      new NextRequest(url("hub.mode=subscribe&hub.verify_token=verify-secreto&hub.challenge=12345")),
    );

    expect(response.status).toBe(200);
    expect(mocks.db.whatsAppAccount.findFirst).toHaveBeenNthCalledWith(2, {
      where: { verifyTokenHash: legacyHash, active: true },
      select: { id: true },
    });
    expect(mocks.db.whatsAppAccount.update).toHaveBeenCalledWith({
      where: { id: "acc_legacy" },
      data: { verifyTokenHash: hashWhatsAppVerifyToken("verify-secreto") },
    });
  });

  it("fica desligado (503) sem WHATSAPP_TOKEN_ENCRYPTION_KEY, sem aceitar hash sem pepper", async () => {
    delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
    const response = await GET(
      new NextRequest(url("hub.mode=subscribe&hub.verify_token=verify-secreto&hub.challenge=12345")),
    );
    expect(response.status).toBe(503);
    expect(mocks.db.whatsAppAccount.findFirst).not.toHaveBeenCalled();
  });
});

describe("webhook — eventos POST", () => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });

  function requestWith(rawBody: string, signature?: string) {
    return new NextRequest("https://app.example.test/api/webhooks/whatsapp", {
      method: "POST",
      body: rawBody,
      headers: {
        "content-type": "application/json",
        ...(signature ? { "x-hub-signature-256": signature } : {}),
      },
    });
  }

  function sign(rawBody: string, secret: string) {
    return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
  }

  it("fica desligado (503) quando WHATSAPP_APP_SECRET não está configurado", async () => {
    const response = await POST(requestWith(body));
    expect(response.status).toBe(503);
    expect(mocks.processWhatsAppWebhook).not.toHaveBeenCalled();
  });

  it("aplica rate limit por IP e responde 429 sem processar o evento", async () => {
    process.env.WHATSAPP_APP_SECRET = "app-secret";
    mocks.consumeRateLimit.mockResolvedValueOnce({ ok: false, count: 301, limit: 300 });

    const response = await POST(requestWith(body, sign(body, "app-secret")));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.processWhatsAppWebhook).not.toHaveBeenCalled();
  });

  it("recusa assinatura ausente ou inválida sem processar o evento", async () => {
    process.env.WHATSAPP_APP_SECRET = "app-secret";
    expect((await POST(requestWith(body))).status).toBe(401);
    expect((await POST(requestWith(body, sign(body, "outro-segredo")))).status).toBe(401);
    expect((await POST(requestWith(`${body} `, sign(body, "app-secret")))).status).toBe(401);
    expect(mocks.processWhatsAppWebhook).not.toHaveBeenCalled();
  });

  it("processa evento com assinatura válida e responde sem cache", async () => {
    process.env.WHATSAPP_APP_SECRET = "app-secret";
    const payload = JSON.parse(body);
    const response = await POST(requestWith(body, sign(body, "app-secret")));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, messages: 1, statuses: 0 });
    expect(mocks.processWhatsAppWebhook).toHaveBeenCalledWith(payload);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("recusa payload acima de 1 MB em bytes UTF-8 (não apenas em caracteres)", async () => {
    process.env.WHATSAPP_APP_SECRET = "app-secret";
    // 400.000 caracteres multibyte (3 bytes cada em UTF-8, ex.: "€") = 1,2 MB, embora .length < 1.000.000.
    const big = "€".repeat(400_000);
    expect(big.length).toBeLessThan(1_000_000);
    expect(Buffer.byteLength(big, "utf8")).toBeGreaterThan(1_000_000);
    const response = await POST(requestWith(big, sign(big, "app-secret")));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ ok: false, reason: "payload_muito_grande" });
    expect(mocks.processWhatsAppWebhook).not.toHaveBeenCalled();
  });

  it("recusa JSON inválido mesmo com assinatura válida e devolve 500 se o processamento falhar", async () => {
    process.env.WHATSAPP_APP_SECRET = "app-secret";
    const broken = "{nao-e-json";
    const invalid = await POST(requestWith(broken, sign(broken, "app-secret")));
    expect(invalid.status).toBe(400);
    expect(mocks.processWhatsAppWebhook).not.toHaveBeenCalled();

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.processWhatsAppWebhook.mockRejectedValueOnce(new Error("falha interna"));
    const failed = await POST(requestWith(body, sign(body, "app-secret")));
    expect(failed.status).toBe(500);
    errorSpy.mockRestore();
  });
});

describe("action: salvar configuração da conta", () => {
  it("restrita a proprietário/administrador", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO"));
    const state = await saveWhatsAppAccountAction(
      {},
      formData({ phoneNumberId: "123456", accessToken: "EAAGtoken", verifyToken: "verify" }),
    );
    expect(state.error).toMatch(/restrita/i);
    expect(mocks.db.whatsAppAccount.upsert).not.toHaveBeenCalled();
  });

  it("exige tokens na primeira configuração e não grava nada", async () => {
    const state = await saveWhatsAppAccountAction({}, formData({ phoneNumberId: "123456", accessToken: "", verifyToken: "" }));
    expect(state.fieldErrors?.accessToken).toBeTruthy();
    expect(state.fieldErrors?.verifyToken).toBeTruthy();
    expect(mocks.db.whatsAppAccount.upsert).not.toHaveBeenCalled();
  });

  it("salva o access token cifrado e o verify token apenas como hash, sem vazar segredos na auditoria", async () => {
    const state = await saveWhatsAppAccountAction(
      {},
      formData({
        phoneNumberId: "123456",
        businessAccountId: "987",
        displayPhoneNumber: "+55 11 99999-0000",
        accessToken: "EAAGtoken-super-secreto",
        verifyToken: "verify-token-secreto",
        aiAutoReply: "on",
        active: "on",
      }),
    );
    expect((state as ActionState).success).toBeTruthy();
    expect(mocks.db.whatsAppAccount.upsert).toHaveBeenCalledTimes(1);
    const args = mocks.db.whatsAppAccount.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ companyId: COMPANY_A });
    expect(args.create).toMatchObject({
      companyId: COMPANY_A,
      phoneNumberId: "123456",
      businessAccountId: "987",
      aiAutoReply: true,
      active: true,
    });
    expect(args.create.encryptedAccessToken).not.toContain("EAAGtoken-super-secreto");
    expect(args.create.encryptedAccessToken.startsWith("wa1.")).toBe(true);
    expect(decryptWhatsAppToken(args.create.encryptedAccessToken, "123456", process.env)).toBe("EAAGtoken-super-secreto");
    expect(args.create.verifyTokenHash).toBe(hashWhatsAppVerifyToken("verify-token-secreto"));
    expect(args.create.verifyTokenHash).not.toContain("verify-token-secreto");

    const auditJson = JSON.stringify(mocks.audit.mock.calls);
    expect(auditJson).not.toContain("EAAGtoken-super-secreto");
    expect(auditJson).not.toContain("verify-token-secreto");
    expect(auditJson).toContain("whatsapp.account_saved");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/whatsapp");
  });

  it("exige novo token ao trocar o Phone Number ID (o AAD do ciphertext muda)", async () => {
    mocks.db.whatsAppAccount.findUnique.mockResolvedValue({ id: "acc_1", phoneNumberId: "123456" });
    const state = await saveWhatsAppAccountAction({}, formData({ phoneNumberId: "654321", accessToken: "", verifyToken: "" }));
    expect(state.fieldErrors?.accessToken).toBeTruthy();
    expect(mocks.db.whatsAppAccount.upsert).not.toHaveBeenCalled();
  });

  it("mantém tokens existentes quando os campos ficam em branco", async () => {
    mocks.db.whatsAppAccount.findUnique.mockResolvedValue({ id: "acc_1", phoneNumberId: "123456" });
    const state = await saveWhatsAppAccountAction(
      {},
      formData({ phoneNumberId: "123456", accessToken: "", verifyToken: "", active: "on" }),
    );
    expect(state.success).toBeTruthy();
    const update = mocks.db.whatsAppAccount.upsert.mock.calls[0][0].update;
    expect("encryptedAccessToken" in update).toBe(false);
    expect("verifyTokenHash" in update).toBe(false);
    expect(update).toMatchObject({ phoneNumberId: "123456", active: true, aiAutoReply: false });
  });

  it("falha fechado sem chave de criptografia configurada", async () => {
    delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
    const state = await saveWhatsAppAccountAction(
      {},
      formData({ phoneNumberId: "123456", accessToken: "EAAGtoken", verifyToken: "verify" }),
    );
    expect(state.error).toContain("WHATSAPP_TOKEN_ENCRYPTION_KEY");
    expect(mocks.db.whatsAppAccount.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("falha fechado ao gravar verify token sem chave configurada, mesmo com conta existente", async () => {
    mocks.db.whatsAppAccount.findUnique.mockResolvedValue({ id: "acc_1", phoneNumberId: "123456" });
    delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
    const state = await saveWhatsAppAccountAction(
      {},
      formData({ phoneNumberId: "123456", accessToken: "", verifyToken: "novo-verify" }),
    );
    expect(state.error).toContain("WHATSAPP_TOKEN_ENCRYPTION_KEY");
    expect(mocks.db.whatsAppAccount.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("transforma violação de unicidade (Phone Number ID/verify token repetido) em erro amigável", async () => {
    mocks.db.whatsAppAccount.upsert.mockRejectedValue({ code: "P2002" });
    const state = await saveWhatsAppAccountAction(
      {},
      formData({ phoneNumberId: "123456", accessToken: "EAAGtoken", verifyToken: "verify" }),
    );
    expect(state.error).toMatch(/já está cadastrado/i);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("action: envio manual de mensagem", () => {
  beforeEach(() => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", assignedToId: null });
  });

  it("valida a mensagem antes de chamar o serviço", async () => {
    const state = await sendWhatsAppMessageAction({}, formData({ conversationId: "conv_1", text: "   " }));
    expect(state.error).toBeTruthy();
    expect(state.fieldErrors?.text).toBeTruthy();
    expect(mocks.sendManualWhatsAppMessage).not.toHaveBeenCalled();
  });

  it("envia com companyId e userId da sessão e registra auditoria sem o texto", async () => {
    mocks.sendManualWhatsAppMessage.mockResolvedValue({ ok: true, messageId: "msg_1" });
    const state = await sendWhatsAppMessageAction(
      {},
      formData({ conversationId: "conv_1", text: "Mensagem confidencial do cliente" }),
    );
    expect(state.success).toBeTruthy();
    expect(mocks.sendManualWhatsAppMessage).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      userId: USER_A,
      conversationId: "conv_1",
      text: "Mensagem confidencial do cliente",
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_A,
        actorUserId: USER_A,
        action: "whatsapp.message_sent",
        entity: "WhatsAppMessage",
        entityId: "msg_1",
      }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("Mensagem confidencial");
  });

  it("informa indisponibilidade sem simular envio quando não há conta ativa", async () => {
    mocks.sendManualWhatsAppMessage.mockResolvedValue({ ok: false, reason: "not_configured" });
    const state = await sendWhatsAppMessageAction({}, formData({ conversationId: "conv_1", text: "Oi" }));
    expect(state.error).toMatch(/indisponível/i);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("registra falha de envio com código, sem conteúdo, e informa o usuário", async () => {
    mocks.sendManualWhatsAppMessage.mockResolvedValue({ ok: false, reason: "send_failed", errorCode: "131047" });
    const state = await sendWhatsAppMessageAction({}, formData({ conversationId: "conv_1", text: "Oi" }));
    expect(state.error).toMatch(/Não foi possível enviar/);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "whatsapp.message_failed",
        entityId: "conv_1",
        metadata: { errorCode: "131047" },
      }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain('"text"');
  });

  it("recusa conversa de outra empresa", async () => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue(null);
    mocks.sendManualWhatsAppMessage.mockResolvedValue({ ok: false, reason: "not_found" });
    const state = await sendWhatsAppMessageAction({}, formData({ conversationId: "conv_b", text: "Oi" }));
    expect(state.error).toMatch(/não encontrada/i);
    expect(mocks.sendManualWhatsAppMessage).not.toHaveBeenCalled();
  });

  it("funcionário não envia mensagem em conversa atribuída a outro membro", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO", "user_func"));
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", assignedToId: "user_other" });
    const state = await sendWhatsAppMessageAction({}, formData({ conversationId: "conv_1", text: "Oi" }));
    expect(state.error).toMatch(/outro membro/);
    expect(mocks.sendManualWhatsAppMessage).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("gestor pode enviar em conversa atribuída a outro membro", async () => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", assignedToId: "user_other" });
    mocks.sendManualWhatsAppMessage.mockResolvedValue({ ok: true, messageId: "msg_2" });
    const state = await sendWhatsAppMessageAction({}, formData({ conversationId: "conv_1", text: "Oi" }));
    expect(state.success).toBeTruthy();
    expect(mocks.sendManualWhatsAppMessage).toHaveBeenCalledTimes(1);
  });
});

describe("actions: atendimento humano", () => {
  it("funcionário não assume conversa já atribuída a outro membro", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO", "user_func"));
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", status: "EM_ATENDIMENTO", assignedToId: "user_other" });
    const state = await takeConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(state.error).toMatch(/outro membro/);
    expect(mocks.db.whatsAppConversation.updateMany).not.toHaveBeenCalled();
  });

  it("funcionário assume conversa sem responsável e pausa IA/automações", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO", "user_func"));
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", status: "ABERTA", assignedToId: null });
    const state = await takeConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(state.success).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).toHaveBeenCalledWith({
      where: { id: "conv_1", companyId: COMPANY_A },
      data: { status: "EM_ATENDIMENTO", assignedToId: "user_func", unreadCount: 0 },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "whatsapp.conversation_assumed", entityId: "conv_1", companyId: COMPANY_A }),
    );
  });

  it("gestor pode assumir conversa de outro membro", async () => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", status: "EM_ATENDIMENTO", assignedToId: "user_other" });
    const state = await takeConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(state.success).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).toHaveBeenCalled();
  });

  it("não encontra conversa de outra empresa (filtro por companyId)", async () => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue(null);
    const state = await takeConversationAction({}, formData({ conversationId: "conv_b" }));
    expect(state.error).toMatch(/não encontrada/i);
    expect(mocks.db.whatsAppConversation.findFirst).toHaveBeenCalledWith({
      where: { id: "conv_b", companyId: COMPANY_A },
      select: { id: true, status: true, assignedToId: true },
    });
    expect(mocks.db.whatsAppConversation.updateMany).not.toHaveBeenCalled();
  });

  it("encerramento é restrito ao responsável ou gestor", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO", "user_func"));
    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", status: "EM_ATENDIMENTO", assignedToId: "user_other" });
    const denied = await closeConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(denied.error).toMatch(/responsável/i);
    expect(mocks.db.whatsAppConversation.updateMany).not.toHaveBeenCalled();

    mocks.db.whatsAppConversation.findFirst.mockResolvedValue({ id: "conv_1", status: "EM_ATENDIMENTO", assignedToId: "user_func" });
    const allowed = await closeConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(allowed.success).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).toHaveBeenCalledWith({
      where: { id: "conv_1", companyId: COMPANY_A },
      data: { status: "ENCERRADA", assignedToId: null, unreadCount: 0 },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "whatsapp.conversation_closed", entityId: "conv_1" }),
    );
  });

  it("reabre apenas conversas da empresa e registra auditoria", async () => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValueOnce(null);
    expect((await reopenConversationAction({}, formData({ conversationId: "conv_b" }))).error).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).not.toHaveBeenCalled();

    mocks.db.whatsAppConversation.findFirst.mockResolvedValueOnce({ id: "conv_1", assignedToId: USER_A });
    const state = await reopenConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(state.success).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).toHaveBeenCalledWith({
      where: { id: "conv_1", companyId: COMPANY_A, status: "ENCERRADA" },
      data: { status: "ABERTA", assignedToId: null, unreadCount: 0 },
    });
  });

  it("reabrir é restrito ao responsável ou gestor", async () => {
    mocks.requireModule.mockResolvedValueOnce(session("FUNCIONARIO", "user_b"));
    mocks.db.whatsAppConversation.findFirst.mockResolvedValueOnce({ id: "conv_1", assignedToId: USER_A });
    const state = await reopenConversationAction({}, formData({ conversationId: "conv_1" }));
    expect(state.error).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).not.toHaveBeenCalled();
  });

  it("marcar como lida exige conversa da empresa, responsável ou gestor", async () => {
    mocks.db.whatsAppConversation.findFirst.mockResolvedValueOnce(null);
    expect((await markConversationReadAction({}, formData({ conversationId: "conv_b" }))).error).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).not.toHaveBeenCalled();

    mocks.db.whatsAppConversation.findFirst.mockResolvedValueOnce({ id: "conv_1", assignedToId: USER_A });
    expect((await markConversationReadAction({}, formData({ conversationId: "conv_1" }))).success).toBeTruthy();
    expect(mocks.db.whatsAppConversation.updateMany).toHaveBeenLastCalledWith({
      where: { id: "conv_1", companyId: COMPANY_A },
      data: { unreadCount: 0 },
    });

    mocks.requireModule.mockResolvedValueOnce(session("FUNCIONARIO", "user_b"));
    mocks.db.whatsAppConversation.findFirst.mockResolvedValueOnce({ id: "conv_1", assignedToId: USER_A });
    const denied = await markConversationReadAction({}, formData({ conversationId: "conv_1" }));
    expect(denied.error).toBeTruthy();
  });
});

describe("actions: automações comerciais", () => {
  it("são restritas a proprietário/administrador", async () => {
    mocks.requireModule.mockResolvedValue(session("FUNCIONARIO"));
    const state = await createWhatsAppAutomationAction(
      {},
      formData({ name: "Boas-vindas", trigger: "PRIMEIRA_MENSAGEM", keywords: "", replyText: "Olá!" }),
    );
    expect(state.error).toMatch(/restrita/i);
    expect(mocks.db.whatsAppAutomation.create).not.toHaveBeenCalled();
  });

  it("palavra-chave exige ao menos uma palavra", async () => {
    const state = await createWhatsAppAutomationAction(
      {},
      formData({ name: "Preços", trigger: "PALAVRA_CHAVE", keywords: " , ", replyText: "Tabela" }),
    );
    expect(state.fieldErrors?.keywords).toBeTruthy();
    expect(mocks.db.whatsAppAutomation.create).not.toHaveBeenCalled();
  });

  it("normaliza palavras-chave sem duplicatas e não coloca a resposta na auditoria", async () => {
    const state = await createWhatsAppAutomationAction(
      {},
      formData({
        name: "Preços",
        trigger: "PALAVRA_CHAVE",
        keywords: "Preço, preco\nHorário; horario",
        replyText: "Resposta comercial confidencial",
      }),
    );
    expect(state.success).toBeTruthy();
    expect(mocks.db.whatsAppAutomation.create).toHaveBeenCalledWith({
      data: {
        companyId: COMPANY_A,
        name: "Preços",
        trigger: "PALAVRA_CHAVE",
        keywords: ["Preço", "Horário"],
        replyText: "Resposta comercial confidencial",
        active: true,
      },
      select: { id: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "whatsapp.automation_created",
        entityId: "auto_1",
        metadata: { trigger: "PALAVRA_CHAVE", keywordsCount: 2 },
      }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("confidencial");
  });

  it("primeira mensagem ignora palavras-chave digitadas", async () => {
    await createWhatsAppAutomationAction(
      {},
      formData({ name: "Boas-vindas", trigger: "PRIMEIRA_MENSAGEM", keywords: "oi", replyText: "Olá!" }),
    );
    expect(mocks.db.whatsAppAutomation.create.mock.calls[0][0].data.keywords).toEqual([]);
  });

  it("pausar/reativar e remover filtram por companyId e recusam automação de outra empresa", async () => {
    mocks.db.whatsAppAutomation.findFirst.mockResolvedValueOnce(null);
    expect((await toggleWhatsAppAutomationAction({}, formData({ automationId: "auto_b" }))).error).toBeTruthy();
    expect(mocks.db.whatsAppAutomation.updateMany).not.toHaveBeenCalled();

    mocks.db.whatsAppAutomation.findFirst.mockResolvedValueOnce({ id: "auto_1", active: true });
    const paused = await toggleWhatsAppAutomationAction({}, formData({ automationId: "auto_1" }));
    expect(paused.success).toBeTruthy();
    expect(mocks.db.whatsAppAutomation.updateMany).toHaveBeenCalledWith({
      where: { id: "auto_1", companyId: COMPANY_A },
      data: { active: false },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "whatsapp.automation_paused", entityId: "auto_1" }),
    );

    mocks.db.whatsAppAutomation.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect((await deleteWhatsAppAutomationAction({}, formData({ automationId: "auto_b" }))).error).toBeTruthy();
    expect(mocks.db.whatsAppAutomation.deleteMany).toHaveBeenCalledWith({
      where: { id: "auto_b", companyId: COMPANY_A },
    });

    mocks.db.whatsAppAutomation.deleteMany.mockResolvedValueOnce({ count: 1 });
    const removed = await deleteWhatsAppAutomationAction({}, formData({ automationId: "auto_1" }));
    expect(removed.success).toBeTruthy();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "whatsapp.automation_deleted", entityId: "auto_1" }),
    );
  });
});
