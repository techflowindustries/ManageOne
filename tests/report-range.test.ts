import { describe, expect, it } from "vitest";
import { resolveRange } from "@/lib/report-range";

const now = new Date("2026-12-12T15:00:00Z");

describe("resolveRange", () => {
  it("mês atual começa no dia 1º à meia-noite de São Paulo", () => {
    const range = resolveRange("mes", now);
    expect(range.preset).toBe("mes");
    expect(range.label).toBe("Mês atual");
    expect(range.from.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(range.to).toBe(now);
  });

  it("últimos 30 dias contam a partir de agora", () => {
    const range = resolveRange("30", now);
    expect(range.label).toBe("Últimos 30 dias");
    expect(now.getTime() - range.from.getTime()).toBe(30 * 86_400_000);
  });

  it("últimos 90 dias contam a partir de agora", () => {
    const range = resolveRange("90", now);
    expect(now.getTime() - range.from.getTime()).toBe(90 * 86_400_000);
  });

  it("ano começa em 1º de janeiro no fuso local", () => {
    const range = resolveRange("ano", now);
    expect(range.label).toBe("Ano 2026");
    expect(range.from.toISOString()).toBe("2026-01-01T03:00:00.000Z");
  });

  it("preset inválido cai no mês atual", () => {
    expect(resolveRange("qualquer", now).preset).toBe("mes");
    expect(resolveRange(undefined, now).preset).toBe("mes");
  });
});
