import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptGmailToken, encryptGmailToken } from "@/lib/services/gmail-crypto";

const previousKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;

beforeAll(() => {
  process.env.GMAIL_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

afterAll(() => {
  if (previousKey === undefined) delete process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
  else process.env.GMAIL_TOKEN_ENCRYPTION_KEY = previousKey;
});

describe("gmail-crypto", () => {
  it("cifra e decifra com AAD do e-mail da caixa", () => {
    const encrypted = encryptGmailToken("refresh-token-secreto", "caixa@example.com");
    expect(encrypted.startsWith("v2.")).toBe(true);
    expect(encrypted).not.toContain("refresh-token-secreto");
    expect(decryptGmailToken(encrypted, "caixa@example.com")).toBe("refresh-token-secreto");
  });

  it("recusa AAD diferente (token copiado para outra caixa)", () => {
    const encrypted = encryptGmailToken("refresh-token-secreto", "caixa@example.com");
    expect(() => decryptGmailToken(encrypted, "outra@example.com")).toThrow();
    expect(() => decryptGmailToken(encrypted)).toThrow();
  });

  it("mantém leitura de token legado sem AAD", () => {
    const legacy = encryptGmailToken("token-legado");
    expect(legacy.startsWith("v2.")).toBe(false);
    expect(decryptGmailToken(legacy)).toBe("token-legado");
    expect(decryptGmailToken(legacy, "caixa@example.com")).toBe("token-legado");
  });

  it("detecta payload adulterado", () => {
    const encrypted = encryptGmailToken("refresh-token-secreto", "caixa@example.com");
    const packed = Buffer.from(encrypted.slice(3), "base64");
    packed[packed.length - 1] ^= 0xff;
    expect(() => decryptGmailToken(`v2.${packed.toString("base64")}`, "caixa@example.com")).toThrow();
  });

  it("rejeita payload curto ou vazio", () => {
    expect(() => decryptGmailToken("")).toThrow();
    expect(() => decryptGmailToken("v2.")).toThrow();
  });
});
