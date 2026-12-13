"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2, Clock3, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PixCopy } from "@/components/pix/pix-copy";
import { createPixChargeAction, checkPixChargeAction, type PixChargeState } from "@/app/(app)/assinatura/actions";
import { PLAN_NAME } from "@/lib/config";
import { formatCurrency } from "@/lib/format";

export type PendingPixCharge = {
  pixCode: string;
  pixQrBase64: string | null;
  expiresAt: string | null;
  amountCents: number;
};

function Feedback({ state }: { state: PixChargeState }) {
  if (state.error) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
        <AlertCircle size={13} aria-hidden /> {state.error}
      </p>
    );
  }
  if (state.success) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-success" role="status">
        <CheckCircle2 size={13} aria-hidden /> {state.success}
      </p>
    );
  }
  if (state.info) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
        <Clock3 size={13} aria-hidden /> {state.info}
      </p>
    );
  }
  return null;
}

function formatExpiry(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

/**
 * Cobrança Pix automática: o QR é exclusivo desta empresa e o aviso de
 * pagamento chega pelo webhook. O botão "verificar agora" é só um atalho para
 * o mesmo caminho — quem decide liberar é sempre a API do provedor.
 */
export function PixAutoPanel({
  charge,
  amountCents,
}: {
  charge: PendingPixCharge | null;
  amountCents: number;
}) {
  const [createState, createAction, creating] = useActionState(createPixChargeAction, {} as PixChargeState);
  const [checkState, checkAction, checking] = useActionState(checkPixChargeAction, {} as PixChargeState);

  const expires = formatExpiry(charge?.expiresAt ?? null);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Pagamento via Pix automático</CardTitle>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {PLAN_NAME} · {formatCurrency(amountCents ?? charge?.amountCents ?? 0)} por mês
          </p>
        </div>
        <Badge tone={charge ? "warning" : "brand"} dot>
          {charge ? "Aguardando pagamento" : "Cobrança não gerada"}
        </Badge>
      </CardHeader>

      <CardBody className="space-y-4">
        {charge ? (
          <>
            <div className="grid gap-4 sm:grid-cols-[196px_1fr]">
              <div className="rounded-lg border border-line bg-white p-2">
                {charge.pixQrBase64 ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`data:image/png;base64,${charge.pixQrBase64}`}
                    alt="QR Code Pix desta cobrança"
                    width={176}
                    height={176}
                    className="mx-auto h-44 w-44 max-w-full object-contain"
                  />
                ) : (
                  <div className="flex h-44 w-full flex-col items-center justify-center rounded-md border border-dashed border-[#d8e0ec] px-3 text-center">
                    <QrCode size={20} className="text-muted" aria-hidden />
                    <p className="mt-1 text-[11px] font-medium text-slate-500">Use o código copia e cola</p>
                  </div>
                )}
                <p className="mt-1.5 text-center text-[10px] leading-tight text-muted">
                  Aponte a câmera do app do banco. Este código vale só para esta empresa.
                </p>
              </div>

              <div>
                <p className="text-[12px] text-muted">
                  Valor exato: <span className="font-medium text-ink">{formatCurrency(charge.amountCents)}</span>
                </p>
                {expires ? (
                  <p className="mt-1 text-[12px] text-muted">
                    Válido até: <span className="font-medium text-ink">{expires}</span>
                  </p>
                ) : null}
                <p className="mt-1 flex items-center gap-1.5 text-[12px] text-muted">
                  <ShieldCheck size={13} className="text-success" aria-hidden /> Confirmação automática e segura
                </p>
                <div className="mt-3">
                  <PixCopy code={charge.pixCode} />
                </div>
              </div>
            </div>

            <Alert tone="info" title="Liberação automática">
              Assim que o banco confirmar o pagamento, o aviso chega ao sistema e a assinatura é ativada sem
              ninguém precisar aprovar. Se preferir, use o botão abaixo para verificar agora.
            </Alert>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <form action={checkAction}>
                <Button type="submit" size="md" disabled={checking} className="w-full sm:w-auto">
                  <RefreshCw size={15} className={checking ? "animate-spin" : undefined} aria-hidden />
                  {checking ? "Verificando..." : "Já paguei — verificar agora"}
                </Button>
              </form>
              <Feedback state={checkState} />
            </div>

            <details className="rounded-lg border border-line bg-surface/60 p-3.5">
              <summary className="cursor-pointer text-[11.5px] font-semibold text-ink">
                Preciso gerar outro código
              </summary>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
                Gere um novo QR apenas se este expirou ou se o valor estiver errado. O código anterior deixa de
                ser aceito para ativar a assinatura.
              </p>
              <form action={createAction} className="mt-2">
                <Button type="submit" size="sm" variant="outline" disabled={creating}>
                  {creating ? "Gerando..." : "Gerar novo QR Code Pix"}
                </Button>
              </form>
              <div className="mt-2">
                <Feedback state={createState} />
              </div>
            </details>
          </>
        ) : (
          <>
            <Alert tone="info" title="Gere sua cobrança Pix">
              O QR Code abaixo é exclusivo da sua empresa e do valor da mensalidade. Depois do pagamento, o
              acesso é liberado automaticamente.
            </Alert>
            <form action={createAction}>
              <Button type="submit" size="md" disabled={creating} className="w-full sm:w-auto">
                <QrCode size={15} aria-hidden />
                {creating ? "Gerando cobrança..." : "Gerar cobrança Pix"}
              </Button>
            </form>
            <Feedback state={createState} />
          </>
        )}
      </CardBody>
    </Card>
  );
}
