import { describe, expect, it } from "vitest";
import {
  CURRENT_PLAN,
  PLAN_CODE,
  PLANS,
  isApiKeyLimitReached,
  resolvePlan,
} from "@/lib/plans";
import {
  AI_MONTHLY_DEFAULT_LIMIT,
  PLAN_DESCRIPTION,
  PLAN_NAME,
  PLAN_PRICE_CENTS,
  PLAN_PRICE_LABEL,
} from "@/lib/config";

describe("catálogo de planos (Etapa 9)", () => {
  it("expõe um único plano vigente com os valores de config.ts", () => {
    expect(PLAN_CODE).toBe("GESTAO360_COMPLETO");
    expect(PLANS).toHaveLength(1);
    expect(CURRENT_PLAN).toEqual({
      code: PLAN_CODE,
      name: PLAN_NAME,
      description: PLAN_DESCRIPTION,
      priceCents: PLAN_PRICE_CENTS,
      priceLabel: PLAN_PRICE_LABEL,
      aiMonthlyLimit: AI_MONTHLY_DEFAULT_LIMIT,
      maxActiveApiKeys: 20,
    });
    expect(CURRENT_PLAN.aiMonthlyLimit).toBe(100);
  });

  it("resolve apenas códigos conhecidos, sem fallback silencioso", () => {
    expect(resolvePlan(PLAN_CODE)).toBe(CURRENT_PLAN);
    expect(resolvePlan("GESTAO360_COMPLETO")).toBe(CURRENT_PLAN);
    expect(resolvePlan("PLANO_INEXISTENTE")).toBeNull();
    expect(resolvePlan("")).toBeNull();
    expect(resolvePlan(null)).toBeNull();
    expect(resolvePlan(undefined)).toBeNull();
  });

  it("aplica o limite de chaves ativas do plano", () => {
    expect(isApiKeyLimitReached(0)).toBe(false);
    expect(isApiKeyLimitReached(19)).toBe(false);
    expect(isApiKeyLimitReached(20)).toBe(true);
    expect(isApiKeyLimitReached(21)).toBe(true);
    expect(isApiKeyLimitReached(-5)).toBe(false);
    expect(isApiKeyLimitReached(Number.NaN)).toBe(false);
    expect(isApiKeyLimitReached(19.9)).toBe(false);
    expect(isApiKeyLimitReached(20.1)).toBe(true);
  });

  it("usa o limite do plano informado (evolução aditiva)", () => {
    const customPlan = { ...CURRENT_PLAN, maxActiveApiKeys: 5 };
    expect(isApiKeyLimitReached(4, customPlan)).toBe(false);
    expect(isApiKeyLimitReached(5, customPlan)).toBe(true);
  });
});
