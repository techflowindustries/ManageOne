import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

describe("senhas", () => {
  it("gera hash scrypt com parâmetros declarados", async () => {
    const hash = await hashPassword("SenhaForte123");
    expect(hash.startsWith("scrypt$32768$8$1$")).toBe(true);
    expect(hash).not.toContain("SenhaForte123");
  });

  it("valida a senha correta", async () => {
    const hash = await hashPassword("SenhaForte123");
    await expect(verifyPassword("SenhaForte123", hash)).resolves.toBe(true);
  });

  it("rejeita senha incorreta", async () => {
    const hash = await hashPassword("SenhaForte123");
    await expect(verifyPassword("SenhaErrada123", hash)).resolves.toBe(false);
  });

  it("rejeita hash malformado sem lançar erro", async () => {
    await expect(verifyPassword("x", "texto-qualquer")).resolves.toBe(false);
    await expect(verifyPassword("x", "scrypt$1$2$3$4$5")).resolves.toBe(false);
  });

  it("gera salt diferente a cada hash", async () => {
    const [a, b] = await Promise.all([hashPassword("SenhaForte123"), hashPassword("SenhaForte123")]);
    expect(a).not.toBe(b);
  });
});
