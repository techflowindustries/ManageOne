import "server-only";
import { mercadopagoRequest } from "@/lib/payments/mercadopago/client";

/**
 * Diagnóstico seguro da conta Mercado Pago usada pelas credenciais do servidor.
 *
 * Usa o Access Token apenas dentro do cliente HTTP do servidor e devolve somente
 * campos não sensíveis para log: tipo de usuário, status do site, se Pix aparece
 * na lista de meios de pagamento e se o e-mail do pagador é o mesmo da conta
 * vendedora (situação que o provedor pode tratar como autopagamento). Nunca
 * retorna token, e-mail, nome ou qualquer credencial.
 */
export type MercadoPagoAccountDiagnostics = {
  userId: string | number | null;
  siteId: string | null;
  countryId: string | null;
  userType: string | null;
  tags: string[];
  siteStatus: string | null;
  pixListed: boolean | null;
  payerEmailMatchesSeller: boolean | null;
  error: string | null;
};

type RawAccount = {
  id?: unknown;
  email?: unknown;
  site_id?: unknown;
  country_id?: unknown;
  user_type?: unknown;
  tags?: unknown;
  status?: unknown;
};

export const EMPTY_ACCOUNT_DIAGNOSTICS: MercadoPagoAccountDiagnostics = {
  userId: null,
  siteId: null,
  countryId: null,
  userType: null,
  tags: [],
  siteStatus: null,
  pixListed: null,
  payerEmailMatchesSeller: null,
  error: null,
};

export async function collectMercadoPagoAccountDiagnostics(input: {
  payerEmail?: string | null;
} = {}): Promise<MercadoPagoAccountDiagnostics> {
  const result: MercadoPagoAccountDiagnostics = { ...EMPTY_ACCOUNT_DIAGNOSTICS, tags: [] };
  try {
    const account = await mercadopagoRequest<RawAccount>({
      method: "GET",
      path: "/users/me",
      timeoutMs: 5000,
    });
    result.userId =
      typeof account.id === "number" || typeof account.id === "string" ? account.id : null;
    result.siteId = typeof account.site_id === "string" ? account.site_id : null;
    result.countryId = typeof account.country_id === "string" ? account.country_id : null;
    result.userType = typeof account.user_type === "string" ? account.user_type : null;
    result.tags = Array.isArray(account.tags)
      ? account.tags.filter((item): item is string => typeof item === "string").slice(0, 10)
      : [];
    const status =
      account.status && typeof account.status === "object"
        ? (account.status as { site_status?: unknown })
        : null;
    result.siteStatus = typeof status?.site_status === "string" ? status.site_status : null;
    if (input.payerEmail && typeof account.email === "string") {
      result.payerEmailMatchesSeller =
        account.email.trim().toLowerCase() === input.payerEmail.trim().toLowerCase();
    }
  } catch (error) {
    result.error = error instanceof Error ? error.name : "erro";
    return result;
  }

  try {
    const methods = await mercadopagoRequest<unknown>({
      method: "GET",
      path: "/v1/payment_methods",
      query: { site_id: result.siteId ?? "MLB" },
      timeoutMs: 5000,
    });
    if (Array.isArray(methods)) {
      result.pixListed = methods.some(
        (item) =>
          item && typeof item === "object" && (item as { id?: unknown }).id === "pix",
      );
    }
  } catch {
    // Mantém `pixListed: null`; o diagnóstico principal já foi coletado.
  }

  return result;
}
