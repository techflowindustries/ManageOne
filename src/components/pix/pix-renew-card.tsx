import Link from "next/link";
import { CreditCard } from "lucide-react";
import { Card, CardBody } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { PLAN_PRICE_CENTS } from "@/lib/config";
import { formatCurrency } from "@/lib/format";

/**
 * Renovação Pix legada desativada: não exibe QR estático nem dados de recebedor.
 * A cobrança dinâmica será apresentada somente quando o fluxo do provedor estiver habilitado.
 */
export function PixRenewCard({ amountCents = PLAN_PRICE_CENTS }: { amountCents?: number }) {
  return (
    <Card>
      <CardBody className="flex items-start gap-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
          <CreditCard size={17} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-ink">Renovação via Pix temporariamente indisponível</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            A cobrança Pix de {formatCurrency(amountCents)} será disponibilizada quando a integração automática estiver validada.
          </p>
          <Alert tone="info" title="Não utilize códigos Pix antigos">
            Para evitar pagamentos enviados à conta incorreta, não use QR Codes ou códigos copia e cola de versões anteriores.
          </Alert>
          <p className="mt-2 text-[11.5px] text-muted">
            Precisa de ajuda?{" "}
            <Link href="/suporte" className="font-medium text-brand hover:text-brand-strong">
              Fale com o suporte
            </Link>
            .
          </p>
        </div>
      </CardBody>
    </Card>
  );
}
