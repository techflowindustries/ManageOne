"use client";

import { useActionState } from "react";
import { CheckCircle2, CreditCard, Loader2, XCircle } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { BillingFeedback } from "@/components/billing/billing-feedback";
import {
  startPreviewSubscriptionSimulationAction,
  failPreviewSubscriptionRenewalAction,
  approvePreviewSubscriptionRenewalAction,
  type BillingState,
} from "@/app/(app)/assinatura/billing-actions";

/** Ferramentas locais de QA. Todas as ações são bloqueadas no servidor fora do Preview. */
export function PreviewSubscriptionSimulator({
  isSimulated,
  accessActive,
}: {
  isSimulated: boolean;
  accessActive: boolean;
}) {
  const [startState, startAction, starting] = useActionState(
    startPreviewSubscriptionSimulationAction,
    {} as BillingState,
  );
  const [failState, failAction, failing] = useActionState(
    failPreviewSubscriptionRenewalAction,
    {} as BillingState,
  );
  const [approveState, approveAction, approving] = useActionState(
    approvePreviewSubscriptionRenewalAction,
    {} as BillingState,
  );

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Simulador de assinatura (Preview)</CardTitle>
          <p className="mt-1 text-[12px] text-muted">Ambiente isolado · sem chamadas ao Mercado Pago</p>
        </div>
        <span className="rounded-full bg-warning-soft px-2 py-1 text-[10px] font-semibold text-warning">TESTE LOCAL</span>
      </CardHeader>
      <CardBody className="space-y-3">
        <Alert tone="info" title={isSimulated ? (accessActive ? "Assinatura simulada ativa" : "Assinatura simulada vencida") : "Simulação ainda não iniciada"}>
          {isSimulated
            ? accessActive
              ? "O período está pago e o acesso deve permanecer liberado."
              : "A renovação foi recusada ou o período venceu. O acesso deve estar bloqueado."
            : "Inicie a simulação para testar a ativação da primeira mensalidade."}
        </Alert>

        {!isSimulated ? (
          <form action={startAction}>
            <Button type="submit" disabled={starting}>
              {starting ? <Loader2 size={14} className="animate-spin" /> : <CreditCard size={14} />}
              {starting ? "Iniciando..." : "Simular assinatura aprovada"}
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <form action={failAction}>
              <Button type="submit" variant="outline" disabled={failing || approving}>
                {failing ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                {failing ? "Simulando..." : "Simular renovação recusada"}
              </Button>
            </form>
            <form action={approveAction}>
              <Button type="submit" disabled={approving || failing}>
                {approving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                {approving ? "Renovando..." : "Simular renovação aprovada"}
              </Button>
            </form>
          </div>
        )}

        <BillingFeedback state={startState} />
        <BillingFeedback state={failState} />
        <BillingFeedback state={approveState} />
        <p className="text-[11px] leading-relaxed text-muted">
          Os registros são gravados somente no banco de Preview e identificados como simulação.
          Nenhum cartão, QR Code, webhook ou cobrança real é utilizado.
        </p>
      </CardBody>
    </Card>
  );
}
