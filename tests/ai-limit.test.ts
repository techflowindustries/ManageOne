import { describe, expect, it } from "vitest";
import { computeAiUsage } from "@/lib/ai-limit";

describe("computeAiUsage", () => {
  it("calcula o saldo do mês", () => {
    const usage = computeAiUsage(100, 37);
    expect(usage).toEqual({ limit: 100, used: 37, remaining: 63, canSend: true, blockedReason: null });
  });

  it("bloqueia quando o limite foi atingido", () => {
    const usage = computeAiUsage(20, 20);
    expect(usage.canSend).toBe(false);
    expect(usage.remaining).toBe(0);
    expect(usage.blockedReason).toBe("exhausted");
  });

  it("consumo acima do limite não gera saldo negativo", () => {
    expect(computeAiUsage(20, 25).remaining).toBe(0);
  });

  it("limite zero desativa a IA", () => {
    expect(computeAiUsage(0, 0)).toMatchObject({ canSend: false, blockedReason: "disabled" });
    expect(computeAiUsage(-5, 0).limit).toBe(0);
  });

  it("valores inválidos viram zero", () => {
    expect(computeAiUsage(Number.NaN, Number.NaN)).toMatchObject({ limit: 0, used: 0, remaining: 0 });
  });
});
