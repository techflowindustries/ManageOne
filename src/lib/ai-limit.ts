/**
 * Regra pura do limite mensal da IA (sem banco), usada pela página e pela ação
 * de chat. Limite 0 desativa o recurso; o mês seguinte reinicia a contagem
 * porque o consumo é gravado por período (AAAA-MM).
 */
export type AiUsageSummary = {
  limit: number;
  used: number;
  remaining: number;
  canSend: boolean;
  blockedReason: "disabled" | "exhausted" | null;
};

export function computeAiUsage(limitInput: number, usedInput: number): AiUsageSummary {
  const toSafeInt = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);
  const limit = toSafeInt(limitInput);
  const used = toSafeInt(usedInput);
  const remaining = Math.max(0, limit - used);
  const blockedReason = limit <= 0 ? "disabled" : remaining === 0 ? "exhausted" : null;
  return { limit, used, remaining, canSend: blockedReason === null, blockedReason };
}
