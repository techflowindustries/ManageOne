import { existsSync } from "node:fs";
import path from "node:path";
import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PixCopy } from "@/components/pix/pix-copy";
import { PLAN_NAME, PLAN_PRICE_CENTS, PLAN_PRICE_LABEL, PIX_QR_PATH, PIX_RECEIVER_NAME } from "@/lib/config";
import { formatCurrency, formatDateTime } from "@/lib/format";

export function PixPaymentPanel({
  awaitingConfirmation,
  amountCents = PLAN_PRICE_CENTS,
}: {
  awaitingConfirmation: boolean;
  amountCents?: number;
}) {
  const qrFile = path.join(process.cwd(), "public", PIX_QR_PATH.replace(/^\//, ""));
  const hasQr = existsSync(qrFile);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Pagamento via Pix</CardTitle>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {PLAN_NAME} · {formatCurrency(amountCents)} por mês
          </p>
        </div>
        <Badge tone="warning" dot>
          {awaitingConfirmation ? "Aguardando confirmação" : "Pagamento pendente"}
        </Badge>
      </CardHeader>

      <CardBody className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[196px_1fr]">
          <div className="rounded-lg border border-line bg-white p-2">
            {hasQr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={PIX_QR_PATH}
                alt={`QR Code Pix do plano ${PLAN_NAME}`}
                width={176}
                height={176}
                className="mx-auto h-44 w-44 max-w-full object-contain"
              />
            ) : (
              <div className="flex h-44 w-full flex-col items-center justify-center rounded-md border border-dashed border-[#d8e0ec] px-3 text-center">
                <p className="text-[11px] font-medium text-slate-500">QR Code original não instalado</p>
                <p className="mt-1 text-[10px] leading-relaxed text-muted">
                  Use o código copia e cola ao lado no aplicativo do banco.
                </p>
              </div>
            )}
            <p className="mt-1.5 text-center text-[10px] leading-tight text-muted">
              Aponte a câmera do app do banco para o código.
            </p>
          </div>

          <div>
            <p className="text-[12px] text-muted">
              Recebedor: <span className="font-medium text-ink">{PIX_RECEIVER_NAME}</span>
            </p>
            <p className="mt-1 text-[12px] text-muted">
              Valor exato: <span className="font-medium text-ink">{formatCurrency(amountCents)}</span>
            </p>
            <p className="mt-1 text-[12px] text-muted">
              Chave: <span className="font-medium text-ink">aleatória (copia e cola)</span>
            </p>
            <div className="mt-3">
              <PixCopy />
            </div>
          </div>
        </div>

        <Alert tone="warning" title="Aguardando confirmação do pagamento.">
          Depois de pagar, não é necessário enviar comprovante por aqui: a confirmação é feita por um
          administrador autorizado, após verificar o recebimento na conta bancária. O acesso é liberado
          automaticamente na sequência.
        </Alert>

        <div className="rounded-lg border border-line bg-surface/60 p-3.5">
          <p className="text-[11.5px] font-semibold text-ink">Instruções</p>
          <ol className="mt-1.5 list-inside list-decimal space-y-1 text-[11.5px] leading-relaxed text-muted">
            <li>Abra o aplicativo do seu banco e escolha pagar com Pix.</li>
            <li>Use o QR Code ou cole o código copia e cola.</li>
            <li>Confirme o valor de {formatCurrency(amountCents)} antes de finalizar.</li>
            <li>Aguarde a confirmação manual do recebimento.</li>
          </ol>
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
            Este código é exclusivo para o plano {PLAN_NAME} no valor de {PLAN_PRICE_LABEL}. Não o utilize
            para outros valores.
          </p>
        </div>

        <p className="text-[10.5px] text-muted">
          Última verificação desta página: {formatDateTime(new Date())}
        </p>
      </CardBody>
    </Card>
  );
}
