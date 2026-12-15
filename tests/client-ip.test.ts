import { describe, expect, it } from "vitest";
import { resolveClientIp } from "@/lib/security/client-ip";

describe("resolveClientIp", () => {
  it("fora da Vercel sem proxy confiável ignora cabeçalhos do cliente", () => {
    // Um cliente forjando X-Real-IP/X-Forwarded-For não troca de bucket.
    expect(
      resolveClientIp({ vercel: false, trustProxy: false, realIp: "203.0.113.7", forwardedFor: "198.51.100.9" }),
    ).toBe("local");
  });

  it("fora da Vercel com proxy confiável usa o último salto válido", () => {
    expect(
      resolveClientIp({ vercel: false, trustProxy: true, realIp: null, forwardedFor: "1.2.3.4, 198.51.100.9" }),
    ).toBe("198.51.100.9");
  });

  it("na Vercel confia em x-real-ip válido", () => {
    expect(resolveClientIp({ vercel: true, trustProxy: false, realIp: "198.51.100.23" })).toBe("198.51.100.23");
  });

  it("na Vercel cai para o último IP válido de x-forwarded-for", () => {
    expect(
      resolveClientIp({ vercel: true, trustProxy: false, realIp: null, forwardedFor: "forjado, 203.0.113.50" }),
    ).toBe("203.0.113.50");
  });

  it("aceita IPv6 válido", () => {
    expect(resolveClientIp({ vercel: true, trustProxy: false, realIp: "2001:db8::1" })).toBe("2001:db8::1");
  });

  it("rejeita valores que não são IP para não inflar a tabela de rate limit", () => {
    expect(resolveClientIp({ vercel: true, trustProxy: false, realIp: "nao-e-ip" })).toBe("local");
    expect(resolveClientIp({ vercel: true, trustProxy: false, realIp: "1.2.3.4; DROP TABLE" })).toBe("local");
    expect(resolveClientIp({ vercel: true, trustProxy: false, realIp: null, forwardedFor: "lixo, , " })).toBe("local");
  });
});
