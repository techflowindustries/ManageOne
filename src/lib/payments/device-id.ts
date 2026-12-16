/**
 * Coleta do Device ID oficial do Mercado Pago no navegador.
 *
 * O script `security.js` do provedor cria a sessão do dispositivo e publica
 * `window.MP_DEVICE_SESSION_ID` (device_id, enviado como `X-Meli-Session-Id`)
 * e `window.MELI_SESSION_ID.meli_session_id` (device_session_id, enviado como
 * `X-Device-Session-Id`). Nada disso é dado do cartão; são identificadores de
 * sessão usados pelo provedor na avaliação antifraude.
 *
 * Se o script for bloqueado (CSP, extensão, falha de rede), as funções
 * degradam sem lançar erro e o pagamento segue sem os cabeçalhos.
 */

export type DeviceIdentifiers = {
  deviceId: string | null;
  deviceSessionId: string | null;
};

const SECURITY_SCRIPT_URL = "https://www.mercadopago.com/v2/security.js";

type DeviceWindow = Window & {
  MP_DEVICE_SESSION_ID?: unknown;
  MELI_SESSION_ID?: { meli_session_id?: unknown };
};

let scriptPromise: Promise<void> | null = null;

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 200 ? trimmed : null;
}

export function readDeviceIdentifiers(): DeviceIdentifiers {
  if (typeof window === "undefined") return { deviceId: null, deviceSessionId: null };
  const source = window as DeviceWindow;
  return {
    deviceId: asNonEmptyString(source.MP_DEVICE_SESSION_ID),
    deviceSessionId: asNonEmptyString(source.MELI_SESSION_ID?.meli_session_id),
  };
}

/** Carrega o security.js uma única vez por página. */
export function loadDeviceIdScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve) => {
    const script = document.createElement("script");
    script.src = SECURITY_SCRIPT_URL;
    script.async = true;
    // `view` define a seção da página para o script do provedor.
    script.setAttribute("view", "checkout");
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      resolve();
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

/**
 * Aguarda o provedor publicar os identificadores, com limite de tempo.
 *
 * Observação: `MELI_SESSION_ID.meli_session_id` é publicado quase imediatamente,
 * então esta função costuma retornar antes de `MP_DEVICE_SESSION_ID` existir.
 * Para o Device ID (enviado como `X-Meli-Session-Id`), use `waitForDeviceId`.
 */
export async function waitForDeviceIdentifiers(timeoutMs = 4000): Promise<DeviceIdentifiers> {
  await loadDeviceIdScript();
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const identifiers = readDeviceIdentifiers();
    if (identifiers.deviceId || identifiers.deviceSessionId || Date.now() >= deadline) {
      return identifiers;
    }
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 150);
    });
  }
}

/**
 * Aguarda especificamente o Device ID (`MP_DEVICE_SESSION_ID`).
 *
 * No fluxo anônimo do `security.js`, o valor é zerado e só é publicado de novo
 * depois de um `POST /v1/device_sessions/anonymous_device_session` disparado
 * cerca de 3 segundos após o carregamento do script. Por isso ler o valor no
 * instante do clique pode devolver `null`; esta função espera até o limite.
 */
export async function waitForDeviceId(timeoutMs = 6000): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const initial = readDeviceIdentifiers().deviceId;
  if (initial) return initial;

  await loadDeviceIdScript();
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const deviceId = readDeviceIdentifiers().deviceId;
    if (deviceId || Date.now() >= deadline) return deviceId;
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 150);
    });
  }
}
