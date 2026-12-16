/**
 * Assinatura simulada da Preview (QA sem provedor).
 *
 * O simulador grava um `providerPreapprovalId` local com este prefixo. Esse
 * valor nunca existe no Mercado Pago: qualquer rotina que fale com o provedor
 * (cancelar, sincronizar, conciliar, processar webhook) precisa reconhecê-lo
 * antes de montar uma URL e agir localmente ou ignorar, nunca chamar a API.
 *
 * Sem banco, sem rede e sem "server-only" — os testes usam o mesmo contrato.
 */

export const PREVIEW_SIMULATION_PREFIX = "preview_sim_";

export function isPreviewSimulationId(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREVIEW_SIMULATION_PREFIX);
}

export function buildPreviewSimulationId(subscriptionId: string): string {
  return `${PREVIEW_SIMULATION_PREFIX}${subscriptionId}`;
}
