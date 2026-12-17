import { describe, expect, it } from "vitest";
import { HEX_COLOR_PATTERN, normalizeHexColor, readableTextOn } from "@/lib/color";
import {
  API_KEY_PREFIX,
  API_KEY_PREFIX_LENGTH,
  LEGACY_API_KEY_PREFIX_LENGTH,
  apiKeyPrefixCandidates,
  extractBearerToken,
  generateApiKeyToken,
} from "@/lib/security/api-keys";
import { verifyPassword } from "@/lib/auth/password";
import {
  API_SCOPES,
  apiKeySchema,
  assignMemberUnitSchema,
  importKindSchema,
  unitSchema,
} from "@/lib/validation/platform";

describe("cor da marca", () => {
  it("aceita apenas hexadecimal #RRGGBB e normaliza para minúsculo", () => {
    expect(HEX_COLOR_PATTERN.test("#1F5AE0")).toBe(true);
    expect(normalizeHexColor("  #1F5AE0 ")).toBe("#1f5ae0");
    expect(normalizeHexColor("")).toBeNull();
    expect(normalizeHexColor(null)).toBeNull();
    expect(normalizeHexColor("#fff")).toBeNull();
    expect(normalizeHexColor("red")).toBeNull();
    expect(normalizeHexColor("#12345g")).toBeNull();
  });

  it("escolhe texto legível conforme a luminância do fundo", () => {
    expect(readableTextOn("#0b1b33")).toBe("#ffffff");
    expect(readableTextOn("#1f5ae0")).toBe("#ffffff");
    expect(readableTextOn("#ffffff")).toBe("#0b1b33");
    expect(readableTextOn("#f6e58d")).toBe("#0b1b33");
    expect(readableTextOn("inválida")).toBe("#ffffff");
    expect(readableTextOn(null)).toBe("#ffffff");
  });
});

describe("chaves de API", () => {
  it("gera token com prefixo conhecido, prefixo curto e hash lento scrypt", async () => {
    const generated = await generateApiKeyToken();
    expect(generated.token.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(generated.prefix).toBe(generated.token.slice(0, API_KEY_PREFIX_LENGTH));
    expect(generated.prefix).toHaveLength(API_KEY_PREFIX_LENGTH);
    expect(generated.prefix.endsWith("_")).toBe(false);
    expect(generated.hash.startsWith("scrypt$")).toBe(true);
    expect(generated.hash).not.toContain(generated.token);
    expect(await verifyPassword(generated.token, generated.hash)).toBe(true);
    expect(await verifyPassword(`${generated.token}x`, generated.hash)).toBe(false);
  });

  it("inclui o prefixo legado de 16 na busca por chaves antigas", () => {
    const token = `${API_KEY_PREFIX}${"a".repeat(32)}`;
    expect(API_KEY_PREFIX_LENGTH).toBeGreaterThan(LEGACY_API_KEY_PREFIX_LENGTH);
    expect(apiKeyPrefixCandidates(token)).toEqual([
      token.slice(0, API_KEY_PREFIX_LENGTH),
      token.slice(0, LEGACY_API_KEY_PREFIX_LENGTH),
    ]);
    expect(apiKeyPrefixCandidates("curto")).toEqual([]);
  });

  it("gera tokens distintos a cada chamada", async () => {
    const generated = await Promise.all(Array.from({ length: 10 }, () => generateApiKeyToken()));
    expect(new Set(generated.map((item) => item.token)).size).toBe(10);
    expect(new Set(generated.map((item) => item.hash)).size).toBe(10);
  });

  it("extrai o token apenas de Authorization: Bearer válido", async () => {
    const token = (await generateApiKeyToken()).token;
    expect(extractBearerToken(`Bearer ${token}`)).toBe(token);
    expect(extractBearerToken(`bearer   ${token}`)).toBe(token);
    expect(extractBearerToken(null)).toBeNull();
    expect(extractBearerToken("")).toBeNull();
    expect(extractBearerToken(token)).toBeNull();
    expect(extractBearerToken(`Basic ${token}`)).toBeNull();
    expect(extractBearerToken("Bearer token-sem-prefixo")).toBeNull();
    expect(extractBearerToken(`Bearer ${API_KEY_PREFIX}curto`)).toBeNull();
    expect(extractBearerToken(`Bearer ${token} extra`)).toBeNull();
  });
});

describe("validação de unidade", () => {
  const base = { name: "Unidade Centro", code: "centro", phone: "", address: "", city: "", state: "" };

  it("normaliza código e UF para maiúsculo", () => {
    const parsed = unitSchema.safeParse({ ...base, code: "centro-1", state: "sp" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.code).toBe("CENTRO-1");
      expect(parsed.data.state).toBe("SP");
    }
  });

  it("rejeita código curto, caracteres inválidos, UF inválida e nome curto", () => {
    expect(unitSchema.safeParse({ ...base, code: "A" }).success).toBe(false);
    expect(unitSchema.safeParse({ ...base, code: "CENTRO 1" }).success).toBe(false);
    expect(unitSchema.safeParse({ ...base, code: "CENTRO@1" }).success).toBe(false);
    expect(unitSchema.safeParse({ ...base, code: "C".repeat(21) }).success).toBe(false);
    expect(unitSchema.safeParse({ ...base, state: "SPX" }).success).toBe(false);
    expect(unitSchema.safeParse({ ...base, name: "X" }).success).toBe(false);
  });

  it("aceita vínculo vazio (remover unidade)", () => {
    expect(assignMemberUnitSchema.safeParse({ membershipId: "m1", unitId: "" }).success).toBe(true);
    expect(assignMemberUnitSchema.safeParse({ membershipId: "", unitId: "" }).success).toBe(false);
  });
});

describe("validação de chave de API e importação", () => {
  it("exige nome e ao menos um escopo permitido", () => {
    expect(apiKeySchema.safeParse({ name: "ERP", scopes: [] }).success).toBe(false);
    expect(apiKeySchema.safeParse({ name: "E", scopes: ["CUSTOMERS_READ"] }).success).toBe(false);
    expect(apiKeySchema.safeParse({ name: "ERP", scopes: ["UNKNOWN_READ"] }).success).toBe(false);
    const parsed = apiKeySchema.safeParse({ name: "ERP", scopes: [...API_SCOPES] });
    expect(parsed.success).toBe(true);
  });

  it("aceita somente os tipos de importação previstos", () => {
    expect(importKindSchema.safeParse("clientes").success).toBe(true);
    expect(importKindSchema.safeParse("produtos").success).toBe(true);
    expect(importKindSchema.safeParse("funcionarios").success).toBe(false);
  });
});
