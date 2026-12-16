import { describe, expect, it, vi } from "vitest";

/**
 * Sem Access Token, o cliente não faz nenhuma chamada de rede. Isso protege
 * desenvolvimento e preview: nada tenta cobrar sem credencial configurada.
 */
vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "");

const { isMercadoPagoConfigured, mercadopagoRequest } = await import(
  "@/lib/payments/mercadopago/client"
);

describe("cliente sem credencial", () => {
  it("não se declara configurado", () => {
    expect(isMercadoPagoConfigured()).toBe(false);
  });

  it("recusa a chamada antes de tocar na rede", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(mercadopagoRequest({ path: "/v1/orders" })).rejects.toMatchObject({
      status: null,
      code: "not_configured",
    });
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
