import "server-only";
import type { ApiScope } from "@prisma/client";
import { db } from "@/lib/db";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/password";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { resolveClientIp } from "@/lib/security/client-ip";
import { apiKeyPrefixCandidates, extractBearerToken } from "@/lib/security/api-keys";
import { getOperationalReport, resolveRange } from "@/lib/services/reports";
import { analyzeCompany } from "@/lib/services/insights";

/**
 * API pública v1 (Etapa 8): somente leitura, autenticada por chave da empresa.
 *
 * - A chave é localizada pelo prefixo e validada com scrypt + tempo constante;
 *   o token em claro nunca é comparado nem armazenado.
 * - Chave inexistente, inativa ou revogada recebe 401 genérico.
 * - Cada recurso exige um escopo explícito; sem o escopo, 403.
 * - Rate limit por chave (120 req/min) com `consumeRateLimit`.
 * - Todas as consultas usam o `companyId` da chave, nunca da requisição.
 */

export const PUBLIC_API_RATE_LIMIT = 120;
export const PUBLIC_API_IP_RATE_LIMIT = 600;
export const PUBLIC_API_RATE_WINDOW_SECONDS = 60;
export const PUBLIC_API_DEFAULT_LIMIT = 50;
export const PUBLIC_API_MAX_LIMIT = 100;

export const PUBLIC_API_RESOURCES = {
  customers: { scope: "CUSTOMERS_READ" },
  appointments: { scope: "APPOINTMENTS_READ" },
  quotes: { scope: "QUOTES_READ" },
  orders: { scope: "ORDERS_READ" },
  products: { scope: "PRODUCTS_READ" },
  summary: { scope: "REPORTS_READ" },
} as const satisfies Record<string, { scope: ApiScope }>;

export type PublicApiResourceName = keyof typeof PUBLIC_API_RESOURCES;

export function isPublicApiResource(value: string): value is PublicApiResourceName {
  return Object.prototype.hasOwnProperty.call(PUBLIC_API_RESOURCES, value);
}

export type PublicApiKey = {
  id: string;
  companyId: string;
  name: string;
  scopes: ApiScope[];
};

export type PublicApiAuthResult =
  | { ok: true; key: PublicApiKey }
  | { ok: false; status: 401 | 429; error: string; retryAfter?: number };

export async function authenticatePublicApiRequest(request: Request): Promise<PublicApiAuthResult> {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) return { ok: false, status: 401, error: "unauthorized" };

  // Limite por IP antes do scrypt: impede que tokens aleatórios consumam CPU
  // sem limite (o limite por chave só existe depois de autenticar).
  const ip = resolveClientIp({
    vercel: process.env.VERCEL === "1",
    trustProxy: process.env.TRUST_PROXY === "1",
    realIp: request.headers.get("x-real-ip"),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const ipLimit = await consumeRateLimit(
    `public-api-ip:${ip}`,
    PUBLIC_API_IP_RATE_LIMIT,
    PUBLIC_API_RATE_WINDOW_SECONDS,
  );
  if (!ipLimit.ok) {
    return {
      ok: false,
      status: 429,
      error: "rate_limited",
      retryAfter: PUBLIC_API_RATE_WINDOW_SECONDS,
    };
  }

  const candidates = await db.apiKey.findMany({
    where: { keyPrefix: { in: apiKeyPrefixCandidates(token) } },
    take: 10,
    select: {
      id: true,
      companyId: true,
      name: true,
      scopes: true,
      active: true,
      revokedAt: true,
      keyHash: true,
    },
  });

  let key: (typeof candidates)[number] | null = null;
  for (const candidate of candidates) {
    if (await verifyPassword(token, candidate.keyHash)) {
      key = candidate;
      break;
    }
  }
  if (!key) {
    // Sempre executa o custo de scrypt quando nada valida, para não revelar por
    // tempo se o prefixo existe ou não.
    await burnPasswordCheck(token);
    return { ok: false, status: 401, error: "unauthorized" };
  }
  if (!key.active || key.revokedAt) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  const limit = await consumeRateLimit(
    `public-api:${key.id}`,
    PUBLIC_API_RATE_LIMIT,
    PUBLIC_API_RATE_WINDOW_SECONDS,
  );
  if (!limit.ok) {
    return {
      ok: false,
      status: 429,
      error: "rate_limited",
      retryAfter: PUBLIC_API_RATE_WINDOW_SECONDS,
    };
  }

  await db.apiKey.updateMany({
    where: { id: key.id, companyId: key.companyId, active: true },
    data: { lastUsedAt: new Date() },
  });

  return {
    ok: true,
    key: { id: key.id, companyId: key.companyId, name: key.name, scopes: key.scopes },
  };
}

/** `null` quando o parâmetro `limit` foi informado fora de 1..100. */
export function parsePublicApiLimit(raw: string | null): number | null {
  if (raw === null) return PUBLIC_API_DEFAULT_LIMIT;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  if (value < 1 || value > PUBLIC_API_MAX_LIMIT) return null;
  return value;
}

export async function fetchPublicApiResource(
  resource: PublicApiResourceName,
  companyId: string,
  limit: number,
): Promise<unknown> {
  switch (resource) {
    case "customers":
      return db.customer.findMany({
        where: { companyId },
        orderBy: [{ name: "asc" }],
        take: limit,
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          marketingOptIn: true,
          createdAt: true,
          updatedAt: true,
        },
      });

    case "appointments": {
      const rows = await db.appointment.findMany({
        where: { companyId },
        orderBy: [{ startsAt: "desc" }],
        take: limit,
        select: {
          id: true,
          title: true,
          startsAt: true,
          endsAt: true,
          status: true,
          priceCents: true,
          customer: { select: { name: true } },
          service: { select: { name: true } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        status: row.status,
        priceCents: row.priceCents,
        customerName: row.customer.name,
        serviceName: row.service?.name ?? row.title,
      }));
    }

    case "quotes": {
      const rows = await db.quote.findMany({
        where: { companyId },
        orderBy: [{ createdAt: "desc" }],
        take: limit,
        select: {
          id: true,
          number: true,
          status: true,
          totalCents: true,
          validUntil: true,
          createdAt: true,
          customer: { select: { name: true } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        number: row.number,
        status: row.status,
        totalCents: row.totalCents,
        validUntil: row.validUntil,
        createdAt: row.createdAt,
        customerName: row.customer.name,
      }));
    }

    case "orders": {
      const rows = await db.workOrder.findMany({
        where: { companyId },
        orderBy: [{ openedAt: "desc" }],
        take: limit,
        select: {
          id: true,
          number: true,
          description: true,
          status: true,
          priority: true,
          valueCents: true,
          openedAt: true,
          dueAt: true,
          customer: { select: { name: true } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        number: row.number,
        description: row.description,
        status: row.status,
        priority: row.priority,
        valueCents: row.valueCents,
        openedAt: row.openedAt,
        dueAt: row.dueAt,
        customerName: row.customer.name,
      }));
    }

    case "products":
      return db.product.findMany({
        where: { companyId },
        orderBy: [{ name: "asc" }],
        take: limit,
        select: {
          id: true,
          name: true,
          code: true,
          quantity: true,
          minStock: true,
          priceCents: true,
          active: true,
          updatedAt: true,
        },
      });

    case "summary": {
      const range = resolveRange("mes");
      const [report, analysis] = await Promise.all([
        getOperationalReport(companyId, range, {}),
        analyzeCompany(companyId),
      ]);
      return {
        range: {
          preset: range.preset,
          label: range.label,
          from: range.from,
          to: range.to,
        },
        report: {
          completedCount: report.completedCount,
          revenueCents: report.revenueCents,
          noShow: report.noShow,
          noShowRate: report.noShowRate,
          ticketCents: report.ticketCents,
          approvedQuotesCount: report.approvedQuotesCount,
          approvedQuotesCents: report.approvedQuotesCents,
          newCustomers: report.newCustomers,
        },
        alerts: analysis.metrics,
      };
    }
  }
}
