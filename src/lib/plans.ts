/**
 * Catálogo de planos e limites (Etapa 9).
 *
 * Módulo puro (sem banco, sem cookies, sem "server-only"): tela, Server
 * Actions, cobrança e testes usam a mesma decisão. Hoje há um único plano
 * comercializado (`GESTAO360_COMPLETO`); novos planos entram aqui de forma
 * aditiva. Código desconhecido não recebe limites por engano.
 */
import {
  AI_MONTHLY_DEFAULT_LIMIT,
  PLAN_DESCRIPTION,
  PLAN_NAME,
  PLAN_PRICE_CENTS,
  PLAN_PRICE_LABEL,
} from "@/lib/config";

export const PLAN_CODE = "GESTAO360_COMPLETO";

export type PlanEntitlements = {
  code: string;
  name: string;
  description: string;
  priceCents: number;
  priceLabel: string;
  /** Limite mensal padrão de mensagens de IA; a empresa ajusta o valor em Configurações. */
  aiMonthlyLimit: number;
  /** Máximo de chaves de API ativas por empresa. */
  maxActiveApiKeys: number;
};

export const PLANS: readonly PlanEntitlements[] = [
  {
    code: PLAN_CODE,
    name: PLAN_NAME,
    description: PLAN_DESCRIPTION,
    priceCents: PLAN_PRICE_CENTS,
    priceLabel: PLAN_PRICE_LABEL,
    aiMonthlyLimit: AI_MONTHLY_DEFAULT_LIMIT,
    maxActiveApiKeys: 20,
  },
];

export const CURRENT_PLAN: PlanEntitlements = PLANS[0]!;

/** Retorna `null` para código ausente ou desconhecido (sem fallback silencioso). */
export function resolvePlan(code: string | null | undefined): PlanEntitlements | null {
  if (!code) return null;
  return PLANS.find((plan) => plan.code === code) ?? null;
}

export function isApiKeyLimitReached(
  activeCount: number,
  plan: PlanEntitlements = CURRENT_PLAN,
): boolean {
  const safeCount = Number.isFinite(activeCount) ? Math.max(0, Math.trunc(activeCount)) : 0;
  return safeCount >= plan.maxActiveApiKeys;
}
