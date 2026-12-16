"use client";

import { useActionState, useEffect } from "react";
import { ExternalLink, QrCode, RefreshCw } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PixCopy } from "@/components/pix/pix-copy";
import { BillingFeedback } from "@/components/billing/billing-feedback";
import {
  createPixOrderAction,
  refreshPixOrderAction,
  type BillingState,
} from "@/app/(app)/assinatura/billing-actions";
import { formatCurrency } from "@/lib/format";
import { readDeviceIdentifiers, waitForDeviceId } from "@/lib/payments/device-id";

export type BillingPixCharge = {
  pixCode: string;
  qrBase64: string | null;
  ticketUrl: string | null;
  expiresAt: string | null;
  amountCents: number;
};

function formatExpiry(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** O QR pode voltar em PNG ou JPEG em base64; o prefixo evita imagem quebrada. */
function qrDataUrl(base64: string | null): string | null {
  if (!base64) return null;
  const payload = base64.includes(",") ? base64.split(",").pop() ?? "" : base64;
  const mime = payload.startsWith("/9j/") ? "image/jpeg" : "image/png";
  return `data:${mime};base64,${payload}`;
}

export function PixOrderPanel({
  charge,
  amountCents,
  enabled,
  testMode,
}: {
  charge: BillingPixCharge | null;
  amountCents: number;
  enabled: boolean;
  testMode: boolean;
}) {
  const [createState, createAction, creating] = useActionState(
    createPixOrderAction,
    {} as BillingState,
  );
  const [refreshState, refreshAction, refreshing] = useActionState(
    refreshPixOrderAction,
    {} as BillingState,
  );
  // Device ID do Mercado Pago (security.js): enviado como X-Meli-Session-Id na
  // criação da order Pix, conforme recomendação do provedor. Inicia a coleta
  // ao montar, mas o valor é lido no momento do envio (o script publica o
  // identificador de forma assíncrona, às vezes segundos depois do onload).
  useEffect(() => {
    if (!enabled) return;
    void waitForDeviceId(8000);
  }, [enabled]);

  const expires = formatExpiry(charge?.expiresAt ?? null);
  const expired = charge?.expiresAt ? new Date(charge.expiresAt).getTime() <= Date.now() : false;
  const image = qrDataUrl(charge?.qrBase64 ?? null);

  if (!enabled) {
    return (
      <Alert tone="info" title="Pix automático indisponível">
        A cobrança Pix automática não está habilitada neste ambiente. Não utilize códigos Pix antigos.
        Fale com o suporte para receber orientações sobre a renovação.
      </Alert>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Pagamento via Pix</CardTitle>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {formatCurrency(amountCents)} por mês · pagamento via Pix pelo Mercado Pago
          </p>
        </div>
        <Badge tone={charge && !expired ? "warning" : "brand"} dot>
          {charge && !expired ? "Aguardando pagamento" : "Sem cobrança aberta"}
        </Badge>
      </CardHeader>

      <CardBody className="space-y-4">
        {charge && !expired ? (
          <>
            {testMode ? (
              <Alert tone="warning" title="Simulação de Pix — não escaneie este QR Code">
                O Mercado Pago não realiza uma transferência Pix neste teste. O cenário APRO atualiza o pagamento automaticamente. Aguarde alguns segundos e use o botão abaixo para consultar a aprovação.
                <p className="mt-1 font-medium">Valor de teste: {formatCurrency(charge.amountCents)}</p>
              </Alert>
            ) : (
            <div className="grid gap-4 sm:grid-cols-[196px_1fr]">
              <div className="rounded-lg border border-line bg-white p-2">
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={image}
                    alt="QR Code Pix desta cobrança"
                    width={176}
                    height={176}
                    className="mx-auto h-44 w-44 max-w-full object-contain"
                  />
                ) : (
                  <div className="flex h-44 w-full flex-col items-center justify-center rounded-md border border-dashed border-[#d8e0ec] px-3 text-center">
                    <QrCode size={20} className="text-muted" aria-hidden />
                    <p className="mt-1 text-[11px] font-medium text-slate-500">
                      Use o código copia e cola
                    </p>
                  </div>
                )}
                <p className="mt-1.5 text-center text-[10px] leading-tight text-muted">
                  Aponte a câmera do app do banco. Este código vale só para esta empresa.
                </p>
              </div>

              <div>
                <p className="text-[12px] text-muted">
                  Valor exato:{" "}
                  <span className="font-medium text-ink">{formatCurrency(charge.amountCents)}</span>
                </p>
                {expires ? (
                  <p className="mt-1 text-[12px] text-muted">
                    Válido até: <span className="font-medium text-ink">{expires}</span>
                  </p>
                ) : null}
                <div className="mt-3">
                  <PixCopy code={charge.pixCode} />
                </div>
                {charge.ticketUrl ? (
                  <a
                    href={charge.ticketUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-medium text-brand hover:text-brand-strong"
                  >
                    Abrir comprovante no Mercado Pago <ExternalLink size={12} aria-hidden />
                  </a>
                ) : null}
              </div>
            </div>
            )}

            {!testMode ? <Alert tone="info" title="Liberação automática">
              Assim que o banco confirmar o pagamento, o aviso chega ao sistema, o Mercado Pago é
              consultado e a assinatura é renovada sem ninguém precisar aprovar.
            </Alert> : null}

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <form action={refreshAction}>
                <Button type="submit" size="md" disabled={refreshing} className="w-full sm:w-auto">
                  <RefreshCw size={15} className={refreshing ? "animate-spin" : undefined} aria-hidden />
                  {refreshing ? "Verificando..." : testMode ? "Verificar aprovação do teste" : "Já paguei — verificar agora"}
                </Button>
              </form>
              <BillingFeedback state={refreshState} />
            </div>
          </>
        ) : (
          <>
            <Alert tone="info" title={testMode ? "Iniciar teste Pix" : "Gere sua cobrança Pix"}>
              {testMode
                ? "Este ambiente usa o cenário oficial de teste do Mercado Pago. Nenhum pagamento real será feito; a aprovação é simulada pelo provedor."
                : "O QR Code é exclusivo da sua empresa e do valor da mensalidade. Depois do pagamento, o acesso é liberado automaticamente. A cada mês você gera uma nova cobrança Pix pelo Mercado Pago."}
            </Alert>
            {expired ? (
              <p className="text-[12px] text-warning">
                A cobrança anterior expirou. Gere uma nova para continuar.
              </p>
            ) : null}
            <form
              action={async (formData) => {
                // O security.js publica o Device ID só ~3s depois de carregar
                // (POST anônimo). Espera o valor antes de enviar, com limite.
                const deviceId = readDeviceIdentifiers().deviceId ?? (await waitForDeviceId(6000));
                if (deviceId) formData.set("deviceId", deviceId);
                createAction(formData);
              }}
            >
              <Button type="submit" size="md" disabled={creating} className="w-full sm:w-auto">
                <QrCode size={15} aria-hidden />
                {creating ? "Gerando teste..." : expired ? (testMode ? "Iniciar novo teste Pix" : "Gerar nova cobrança Pix") : (testMode ? "Iniciar teste Pix" : "Gerar cobrança Pix")}
              </Button>
            </form>
            <BillingFeedback state={createState} />
          </>
        )}
      </CardBody>
    </Card>
  );
}
