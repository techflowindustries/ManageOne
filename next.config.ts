import type { NextConfig } from "next";

/**
 * Cabeçalhos de segurança e Content Security Policy.
 *
 * A CSP é montada por ambiente porque o Next.js em desenvolvimento usa `eval`
 * (source maps/HMR) e WebSocket — nada disso pode ir para produção.
 *
 * Origens do Mercado Pago liberadas (escopo do fornecedor, sem `https:` solto):
 * - `https://*.mercadopago.com` em `script-src`: o MercadoPago.js v2 é servido
 *   por `sdk.mercadopago.com` e pode carregar complementos do domínio do país
 *   (`www.mercadopago.com.br`);
 * - `https://www.mercadolibre.com` em `script-src`/`connect-src`: host oficial
 *   do widget injetado pelo `security.js` (coleta do Device ID antifraude);
 * - `https://*.mercadopago.com` em `frame-src`: os campos PCI (número, validade
 *   e CVV) são iframes do provedor — sem isso o CardForm não monta;
 * - `https://*.mercadopago.com` em `connect-src`: tokenização, eventos e
 *   consultas feitas pelo próprio SDK no navegador.
 *
 * `'unsafe-inline'` em `script-src`/`style-src` é exigência do App Router do
 * Next.js 15 sem nonce (bootstrap/hydration e estilos inline). Trocar por
 * nonce exige middleware e tornaria as páginas dinâmicas; fica documentado como
 * evolução, não como requisito para o sandbox.
 */
const isProduction = process.env.NODE_ENV === "production";

function buildContentSecurityPolicy(): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
    "form-action": ["'self'"],
    // Equivalente ao X-Frame-Options: DENY, mantido para navegadores modernos.
    "frame-ancestors": ["'none'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      "https://*.mercadopago.com",
      "https://www.mercadolibre.com",
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://*.mercadopago.com"],
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'",
      "https://*.mercadopago.com",
      "https://www.mercadolibre.com",
    ],
    "frame-src": ["'self'", "https://*.mercadopago.com"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'"],
  };

  if (!isProduction) {
    // Desenvolvimento: React Refresh usa eval e o HMR abre um WebSocket.
    directives["script-src"].push("'unsafe-eval'");
    directives["connect-src"].push("ws:", "http://localhost:*", "http://127.0.0.1:*");
  } else {
    // Produção é sempre HTTPS (HSTS já é enviado).
    directives["upgrade-insecure-requests"] = [];
  }

  return Object.entries(directives)
    .map(([name, values]) => (values.length ? `${name} ${values.join(" ")}` : name))
    .join("; ");
}

const CONTENT_SECURITY_POLICY = buildContentSecurityPolicy();

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "prisma"],
  poweredByHeader: false,
  experimental: {
    // Upload de documentos (Etapa 5): o limite é validado também na action
    // (10 MB); a margem cobre o overhead do multipart/form-data.
    serverActions: {
      bodySizeLimit: "12mb",
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: isProduction
          ? [...securityHeaders, { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
          : securityHeaders,
      },
    ];
  },
};

export default nextConfig;
