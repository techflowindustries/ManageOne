import { existsSync } from "node:fs";
import path from "node:path";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { Card, CardBody } from "@/components/ui/card";
import { PixCopy } from "@/components/pix/pix-copy";
import { PIX_QR_PATH, PIX_RECEIVER_NAME, PLAN_NAME, PLAN_PRICE_CENTS, PLAN_PRICE_LABEL } from "@/lib/config";
import { formatCurrency } from "@/lib/format";

/**
 * Renovação de uma assinatura já ativa: mostra o mesmo QR original do plano.
 * Nada aqui confirma pagamento — a confirmação continua manual, feita por um
 * administrador da plataforma após verificar o recebimento.
 */
export function PixRenewCard({ amountCents = PLAN_PRICE_CENTS }: { amountCents?: number }) {
  const qrFile = path.join(process.cwd(), "public", PIX_QR_PATH.replace(/^\//, ""));
  const hasQr = existsSync(qrFile);

  return (
    <Card>
      <CardBody className="flex items-start gap-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
          <CreditCard size={17} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-ink">Renovar com Pix</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Use o mesmo QR Code do plano {PLAN_NAME} ({formatCurrency(amountCents)} por mês) para o próximo
            período. Recebedor: <span className="font-medium text-ink">{PIX_RECEIVER_NAME}</span>.
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            {hasQr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={PIX_QR_PATH}
                alt={`QR Code Pix do plano ${PLAN_NAME}`}
                width={160}
                height={160}
                className="h-40 w-40 rounded-md border border-line bg-white object-contain"
              />
            ) : (
              <p className="rounded-lg border border-dashed border-[#d8e0ec] px-3 py-2 text-[11px] text-muted">
                QR Code original não instalado. Use o código copia e cola.
              </p>
            )}
            <div className="min-w-[240px] flex-1">
              <PixCopy />
              <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                Código exclusivo para {PLAN_PRICE_LABEL}. Após pagar, a renovação é registrada por um
                administrador autorizado.
              </p>
              <p className="mt-2 text-[11.5px] text-muted">
                Precisa de ajuda?{" "}
                <Link href="/suporte" className="font-medium text-brand hover:text-brand-strong">
                  Fale com o suporte
                </Link>
                .
              </p>
            </div>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
