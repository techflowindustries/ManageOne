"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CreditCard, Loader2, Lock } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Label, Select } from "@/components/ui/card";
import { BillingFeedback } from "@/components/billing/billing-feedback";
import {
  subscribeWithCardAction,
  type BillingState,
} from "@/app/(app)/assinatura/billing-actions";
import { formatCurrency } from "@/lib/format";
import {
  readDeviceIdentifiers,
  waitForDeviceId,
} from "@/lib/payments/device-id";

/**
 * Assinatura recorrente no cartão.
 *
 * O número do cartão, a validade e o CVV são digitados dentro de iframes do
 * Mercado Pago (`https://sdk.mercadopago.com/js/v2`). Ao servidor chega apenas
 * o token de uso único — nada de PAN, CVV ou token de cartão é gravado.
 *
 * O `<form>` nunca é enviado nativamente: o `onSubmit` do React impede o
 * envio e o CardForm só devolve o token pelo callback. Sem isso, um clique com
 * o SDK bloqueado mandaria os campos crus para o servidor.
 */

const SDK_URL = "https://sdk.mercadopago.com/js/v2";

type CardFormData = {
  token?: string;
  paymentMethodId?: string;
  issuerId?: string;
  installments?: string;
  lastFourDigits?: string;
};

type CardFormInstance = {
  getCardFormData: () => CardFormData;
  unmount?: () => void;
};

type MercadoPagoInstance = {
  cardForm: (settings: Record<string, unknown>) => CardFormInstance;
};

type MercadoPagoConstructor = new (
  publicKey: string,
  options?: { locale?: string },
) => MercadoPagoInstance;

declare global {
  interface Window {
    MercadoPago?: MercadoPagoConstructor;
  }
}

let sdkPromise: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.MercadoPago) return Promise.resolve();
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error("Não foi possível carregar o formulário seguro de cartão."));
    };
    document.head.appendChild(script);
  });

  return sdkPromise;
}

export function CardSubscriptionForm({
  publicKey,
  enabled,
  amountCents,
  payerEmail,
  planName,
}: {
  publicKey: string;
  enabled: boolean;
  amountCents: number;
  payerEmail: string;
  planName: string;
}) {
  const [state, action, pending] = useActionState(subscribeWithCardAction, {} as BillingState);
  const formRef = useRef<HTMLFormElement>(null);
  const cardFormRef = useRef<CardFormInstance | null>(null);
  const [sdkState, setSdkState] = useState<"loading" | "ready" | "error">("loading");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !publicKey) return;
    let cancelled = false;

    // Coleta os identificadores de dispositivo do Mercado Pago em paralelo ao
    // SDK. São lidos no envio e repassados ao servidor nos headers da criação
    // da assinatura (recomendação oficial para aprovação/antifraude).
    void waitForDeviceId(8000);

    loadSdk()
      .then(() => {
        if (cancelled || !window.MercadoPago) return;
        const mp = new window.MercadoPago(publicKey, { locale: "pt-BR" });

        const cardForm = mp.cardForm({
          amount: (amountCents / 100).toFixed(2),
          iframe: true,
          form: {
            id: "form-checkout",
            cardNumber: {
              id: "form-checkout__cardNumber",
              placeholder: "Número do cartão",
            },
            expirationDate: {
              id: "form-checkout__expirationDate",
              placeholder: "MM/AA",
            },
            securityCode: {
              id: "form-checkout__securityCode",
              placeholder: "Código de segurança",
            },
            cardholderName: {
              id: "form-checkout__cardholderName",
              placeholder: "Nome impresso no cartão",
            },
            issuer: {
              id: "form-checkout__issuer",
              placeholder: "Banco emissor",
            },
            installments: {
              id: "form-checkout__installments",
              placeholder: "Parcelas",
            },
            identificationType: {
              id: "form-checkout__identificationType",
              placeholder: "Tipo de documento",
            },
            identificationNumber: {
              id: "form-checkout__identificationNumber",
              placeholder: "Número do documento",
            },
            cardholderEmail: {
              id: "form-checkout__cardholderEmail",
              placeholder: "E-mail",
            },
          },
          callbacks: {
            onFormMounted: (error: unknown) => {
              if (error) {
                setSdkState("error");
                setLocalError("O formulário seguro do Mercado Pago não carregou. Recarregue a página.");
                return;
              }
              setSdkState("ready");
            },
            onSubmit: async (event: Event) => {
              event.preventDefault();
              if (!cardFormRef.current) return;

              const data = cardFormRef.current.getCardFormData();
              if (!data.token) {
                setLocalError(
                  "Não foi possível validar o cartão. Confira os dados e tente novamente.",
                );
                return;
              }

              setLocalError(null);
              const formData = new FormData();
              formData.set("cardToken", data.token);
              formData.set("paymentMethodId", data.paymentMethodId ?? "");
              formData.set("cardBrand", data.paymentMethodId ?? "");
              formData.set("cardLast4", data.lastFourDigits ?? "");
              // Identificadores de sessão do dispositivo (nunca dados do cartão).
              // O Device ID pode demorar ~3s para aparecer no fluxo anônimo do
              // security.js; se ainda não veio, espera um pouco antes de enviar.
              const device = readDeviceIdentifiers();
              if (device.deviceSessionId) formData.set("deviceSessionId", device.deviceSessionId);
              const deviceId = device.deviceId ?? (await waitForDeviceId(1500));
              if (deviceId) formData.set("deviceId", deviceId);
              action(formData);
            },
            onError: () => {
              setLocalError("Não foi possível ler os dados do cartão. Preencha novamente.");
            },
          },
        });

        cardFormRef.current = cardForm;
      })
      .catch(() => {
        if (cancelled) return;
        setSdkState("error");
        setLocalError("Não foi possível carregar o formulário seguro do Mercado Pago.");
      });

    return () => {
      cancelled = true;
      cardFormRef.current?.unmount?.();
      cardFormRef.current = null;
    };
  }, [action, amountCents, enabled, publicKey]);

  if (!enabled) {
    return (
      <Alert tone="info" title="Cartão recorrente indisponível">
        A cobrança automática no cartão não está habilitada neste ambiente. Fale com o suporte
        para verificar as formas de pagamento disponíveis.
      </Alert>
    );
  }

  if (!publicKey) {
    return (
      <Alert tone="warning" title="Configuração incompleta">
        A chave pública do Mercado Pago não está configurada neste ambiente. O cartão fica
        indisponível até o suporte concluir a configuração.
      </Alert>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Cobrança automática no cartão</CardTitle>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {formatCurrency(amountCents)} por mês · cobrança à vista, sem parcelamento
          </p>
        </div>
        <Badge tone="brand" dot>
          Recorrente
        </Badge>
      </CardHeader>

      <CardBody className="space-y-4">
        <Alert tone="info" title="Como funciona">
          O cartão é cadastrado uma única vez e o Mercado Pago cobra a mensalidade a cada mês, sem
          você precisar lembrar. Dá para cancelar quando quiser, e o acesso continua até o fim do
          período já pago.
        </Alert>

        <form
          id="form-checkout"
          ref={formRef}
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(event) => event.preventDefault()}
        >
          <Field label="Número do cartão" className="sm:col-span-2">
            <div
              id="form-checkout__cardNumber"
              className="h-[42px] w-full overflow-hidden rounded-lg border border-line bg-white px-3 py-2.5"
            />
          </Field>

          <Field label="Validade">
            <div
              id="form-checkout__expirationDate"
              className="h-[42px] w-full overflow-hidden rounded-lg border border-line bg-white px-3 py-2.5"
            />
          </Field>

          <Field label="Código de segurança">
            <div
              id="form-checkout__securityCode"
              className="h-[42px] w-full overflow-hidden rounded-lg border border-line bg-white px-3 py-2.5"
            />
          </Field>

          <Field label="Nome impresso no cartão" htmlFor="form-checkout__cardholderName" className="sm:col-span-2">
            <Input id="form-checkout__cardholderName" name="cardholderName" autoComplete="cc-name" />
          </Field>

          <Field label="Tipo de documento" htmlFor="form-checkout__identificationType">
            <Select id="form-checkout__identificationType" name="identificationType" defaultValue="CPF">
              <option value="CPF">CPF</option>
              <option value="CNPJ">CNPJ</option>
            </Select>
          </Field>

          <Field label="Número do documento" htmlFor="form-checkout__identificationNumber">
            <Input
              id="form-checkout__identificationNumber"
              name="identificationNumber"
              inputMode="numeric"
              autoComplete="off"
            />
          </Field>

          <Field
            label="E-mail do titular"
            htmlFor="form-checkout__cardholderEmail"
            hint="Usamos o e-mail da sua conta."
            className="sm:col-span-2"
          >
            <Input
              id="form-checkout__cardholderEmail"
              name="cardholderEmail"
              type="email"
              autoComplete="email"
              defaultValue={payerEmail}
              readOnly
            />
          </Field>

          {/* Campos que o SDK popula sozinho: banco emissor e parcelas (sempre 1). */}
          <div className="hidden" aria-hidden>
            <Label htmlFor="form-checkout__issuer">Banco emissor</Label>
            <select id="form-checkout__issuer" name="issuer" />
            <Label htmlFor="form-checkout__installments">Parcelas</Label>
            <select id="form-checkout__installments" name="installments" />
          </div>

          <div className="sm:col-span-2">
            <Button
              type="submit"
              size="md"
              disabled={pending || sdkState !== "ready"}
              className="w-full sm:w-auto"
            >
              {pending ? (
                <Loader2 size={15} className="animate-spin" aria-hidden />
              ) : (
                <CreditCard size={15} aria-hidden />
              )}
              {pending ? "Ativando..." : `Ativar ${planName} no cartão`}
            </Button>
          </div>
        </form>

        <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
          <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />
          Os dados do cartão são digitados dentro do ambiente seguro do Mercado Pago. O ManageOne
          recebe apenas um código temporário e guarda somente a bandeira e os 4 últimos dígitos,
          para você identificar o cartão.
        </p>

        {sdkState === "loading" ? (
          <p className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
            <Loader2 size={13} className="animate-spin" aria-hidden /> Carregando formulário seguro...
          </p>
        ) : null}

        {localError ? (
          <p className="text-[12px] text-danger" role="alert">
            {localError}
          </p>
        ) : null}

        <BillingFeedback state={state} />
      </CardBody>
    </Card>
  );
}
