import { describe, expect, it } from "vitest";
import {
  formatCurrency,
  initials,
  monthKey,
  parseCents,
  parseMoneyCents,
  parseQuantity,
  slugNumber,
  toDateKey,
  truncate,
  zonedDateTimeToUtc,
} from "@/lib/format";

describe("parseCents", () => {
  it("aceita formato brasileiro com milhar", () => {
    expect(parseCents("1.234,56")).toBe(123456);
  });

  it("aceita vírgula decimal", () => {
    expect(parseCents("79,90")).toBe(7990);
  });

  it("aceita ponto decimal", () => {
    expect(parseCents("79.90")).toBe(7990);
  });

  it("ignora símbolo de moeda e espaços", () => {
    expect(parseCents("R$ 1.000,00")).toBe(100000);
  });

  it("retorna null para vazio ou inválido", () => {
    expect(parseCents("")).toBeNull();
    expect(parseCents(null)).toBeNull();
    expect(parseCents("abc")).toBeNull();
  });

  it("arredonda para o centavo mais próximo", () => {
    expect(parseCents("10,005")).toBe(1001);
  });
});

describe("parseMoneyCents", () => {
  it("trata campo vazio como zero", () => {
    expect(parseMoneyCents("")).toBe(0);
    expect(parseMoneyCents(null)).toBe(0);
    expect(parseMoneyCents(undefined)).toBe(0);
  });

  it("aceita valores positivos e zero", () => {
    expect(parseMoneyCents("79,90")).toBe(7990);
    expect(parseMoneyCents("0")).toBe(0);
    expect(parseMoneyCents("R$ 1.234,56")).toBe(123456);
  });

  it("rejeita valores negativos e texto inválido", () => {
    expect(parseMoneyCents("-10")).toBeNull();
    expect(parseMoneyCents("-0,01")).toBeNull();
    expect(parseMoneyCents("abc")).toBeNull();
  });
});

describe("parseQuantity", () => {
  it("converte decimal com vírgula", () => {
    expect(parseQuantity("2,5")).toBe(2.5);
  });

  it("mantém números inteiros", () => {
    expect(parseQuantity("12")).toBe(12);
  });

  it("retorna null quando não há número", () => {
    expect(parseQuantity("")).toBeNull();
  });
});

describe("formatCurrency", () => {
  it("formata centavos em reais", () => {
    const text = formatCurrency(7990).replace(/\s/g, " ");
    expect(text).toContain("79,90");
    expect(text).toContain("R$");
  });

  it("trata nulo como zero", () => {
    expect(formatCurrency(null).replace(/\s/g, " ")).toContain("0,00");
  });
});

describe("datas no fuso de São Paulo", () => {
  it("converte data e hora locais em UTC", () => {
    const utc = zonedDateTimeToUtc("2026-12-12", "09:30");
    expect(utc.toISOString()).toBe("2026-12-12T12:30:00.000Z");
    expect(toDateKey(utc)).toBe("2026-12-12");
  });

  it("agrupa o mês pelo fuso local, não por UTC", () => {
    // 01/01/2026 02:00 UTC = 31/12/2025 23:00 em São Paulo.
    expect(monthKey(new Date("2026-01-01T02:00:00Z"))).toBe("2025-12");
  });
});

describe("texto", () => {
  it("gera iniciais de nome completo", () => {
    expect(initials("Ana Maria Demo")).toBe("AD");
    expect(initials("Ana")).toBe("AN");
    expect(initials("   ")).toBe("?");
  });

  it("trunca com reticências no limite?", () => {
    expect(truncate("abcdef", 5)).toBe("abcd…");
    expect(truncate("abc", 5)).toBe("abc");
  });

  it("numera documentos com quatro dígitos", () => {
    expect(slugNumber(7, "OS")).toBe("OS-0007");
    expect(slugNumber(12345, "ORC")).toBe("ORC-12345");
  });
});
