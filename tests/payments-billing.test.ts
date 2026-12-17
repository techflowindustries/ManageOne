import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  nextMonthlyPeriodEnd,
} from "@/lib/payments/rules";
import {
  canStartPix,
  canStartRecurring,
  hasActiveAccess,
  hasModuleAccess,
  isRecurringActive,
  resolveNextChargeAt,
  shouldCancelImmediately,
  type RecurringStateSnapshot,
} from "@/lib/payments/billing-rules";

const utc = (year: number, month: number, day: number, hours = 12) =>
  new Date(Date.UTC(year, month - 1, day, hours, 0, 0));

const iso = (date: Date) => date.toISOString();

describe("addMonthsClamped", () => {
  it("preserva o dia quando o mês de destino tem esse dia", () => {
    expect(iso(addMonthsClamped(utc(2026, 12, 15), 1))).toBe("2027-01-15T12:00:00.000Z");
    expect(iso(addMonthsClamped(utc(2026, 1, 10), 2))).toBe("2026-03-10T12:00:00.000Z");
  });

  it("ajusta o fim do mês em vez de transbordar para o mês seguinte", () => {
    // 31/01 + 1 mês = 28/02, nunca 03/03.
    expect(iso(addMonthsClamped(utc(2026, 1, 31), 1))).toBe("2026-02-28T12:00:00.000Z");
    // 31/03 + 1 mês = 30/04.
    expect(iso(addMonthsClamped(utc(2026, 3, 31), 1))).toBe("2026-04-30T12:00:00.000Z");
    // 31/08 + 1 mês = 30/09.
    expect(iso(addMonthsClamped(utc(2026, 8, 31), 1))).toBe("2026-09-30T12:00:00.000Z");
  });

  it("respeita ano bissexto", () => {
    expect(iso(addMonthsClamped(utc(2028, 1, 31), 1))).toBe("2028-02-29T12:00:00.000Z");
    expect(iso(addMonthsClamped(utc(2028, 2, 29), 12))).toBe("2029-02-28T12:00:00.000Z");
  });

  it("atravessa a virada do ano sem perder o dia", () => {
    expect(iso(addMonthsClamped(utc(2026, 12, 31), 1))).toBe("2027-01-31T12:00:00.000Z");
  });

  it("com zero meses devolve a mesma data", () => {
    const date = utc(2026, 6, 30, 23);
    expect(iso(addMonthsClamped(date, 0))).toBe(iso(date));
  });
});

describe("nextMonthlyPeriodEnd", () => {
  it("soma um mês ao período vigente quando ele ainda não venceu", () => {
    const now = utc(2026, 12, 13);
    const end = nextMonthlyPeriodEnd(utc(2027, 1, 12), now);
    expect(iso(end)).toBe("2027-02-12T12:00:00.000Z");
  });

  it("parte de hoje quando o período já venceu", () => {
    const now = utc(2026, 12, 13);
    const end = nextMonthlyPeriodEnd(utc(2026, 11, 1), now);
    expect(iso(end)).toBe("2027-01-13T12:00:00.000Z");
  });

  it("não é uma soma de 30 dias", () => {
    const now = utc(2026, 1, 15);
    const end = nextMonthlyPeriodEnd(null, now);
    const diffDays = Math.round((end.getTime() - now.getTime()) / 86_400_000);
    expect(diffDays).toBe(31); // 15/01 -> 15/02
    expect(iso(addMonthsClamped(utc(2026, 1, 31), 1))).toBe("2026-02-28T12:00:00.000Z");
  });

  it("também ajusta o fim do mês ao renovar", () => {
    const end = nextMonthlyPeriodEnd(utc(2026, 1, 31), utc(2026, 1, 20));
    expect(iso(end)).toBe("2026-02-28T12:00:00.000Z");
  });
});

describe("hasActiveAccess", () => {
  const now = utc(2026, 12, 13);

  it("libera enquanto o período não venceu", () => {
    expect(
      hasActiveAccess({ status: "ATIVA", currentPeriodEnd: utc(2026, 12, 14) }, now),
    ).toBe(true);
  });

  it("bloqueia exatamente no vencimento (comportamento histórico)", () => {
    expect(hasActiveAccess({ status: "ATIVA", currentPeriodEnd: now }, now)).toBe(false);
    expect(
      hasActiveAccess({ status: "ATIVA", currentPeriodEnd: new Date(now.getTime() - 1) }, now),
    ).toBe(false);
  });

  it("aplica a tolerância de dias depois do vencimento", () => {
    const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
    const fourDaysAgo = new Date(now.getTime() - 4 * 86_400_000);

    expect(hasActiveAccess({ status: "ATIVA", currentPeriodEnd: twoDaysAgo }, now, 3)).toBe(true);
    expect(hasActiveAccess({ status: "ATIVA", currentPeriodEnd: fourDaysAgo }, now, 3)).toBe(false);
  });

  it("tolerância zero desliga a carência", () => {
    const oneDayAgo = new Date(now.getTime() - 86_400_000);
    expect(hasActiveAccess({ status: "ATIVA", currentPeriodEnd: oneDayAgo }, now, 0)).toBe(false);
  });

  it("assinatura cancelada ou suspensa nunca libera, mesmo com período futuro", () => {
    expect(
      hasActiveAccess({ status: "CANCELADA", currentPeriodEnd: utc(2027, 6, 1) }, now),
    ).toBe(false);
    expect(
      hasActiveAccess({ status: "SUSPENSA", currentPeriodEnd: utc(2027, 6, 1) }, now),
    ).toBe(false);
  });

  it("sem assinatura ou sem período, bloqueia", () => {
    expect(hasActiveAccess(null, now)).toBe(false);
    expect(hasActiveAccess(undefined, now)).toBe(false);
    expect(hasActiveAccess({ status: "ATIVA", currentPeriodEnd: null }, now)).toBe(false);
  });

  it("aceita a data serializada (ISO) que vem da sessão", () => {
    expect(
      hasActiveAccess({ status: "ATIVA", currentPeriodEnd: utc(2026, 12, 20).toISOString() }, now),
    ).toBe(true);
  });
});

describe("hasModuleAccess", () => {
  const now = utc(2026, 12, 13);
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);

  it("libera apenas assinatura ATIVA com período vigente", () => {
    expect(hasModuleAccess({ status: "ATIVA", currentPeriodEnd: utc(2026, 12, 14) }, now)).toBe(true);
    expect(hasModuleAccess({ status: "ATIVA", currentPeriodEnd: now }, now)).toBe(false);
  });

  it("respeita a carência configurada (mesma regra do login e dos módulos)", () => {
    // Caso de regressão: o login redirecionava para /assinatura no período de
    // carência embora requireActiveSubscription liberasse os módulos.
    expect(hasModuleAccess({ status: "ATIVA", currentPeriodEnd: twoDaysAgo }, now, 5)).toBe(true);
    expect(hasModuleAccess({ status: "ATIVA", currentPeriodEnd: twoDaysAgo }, now, 0)).toBe(false);
    expect(hasModuleAccess({ status: "ATIVA", currentPeriodEnd: twoDaysAgo }, now, 1)).toBe(false);
  });

  it("não libera status diferente de ATIVA, mesmo dentro da carência", () => {
    for (const status of ["AGUARDANDO_PAGAMENTO", "VENCIDA", "SUSPENSA", "CANCELADA"] as const) {
      expect(hasModuleAccess({ status, currentPeriodEnd: utc(2027, 1, 1) }, now, 5)).toBe(false);
    }
    expect(hasModuleAccess(null, now, 5)).toBe(false);
    expect(hasModuleAccess(undefined, now, 5)).toBe(false);
    expect(hasModuleAccess({ status: "ATIVA", currentPeriodEnd: null }, now, 5)).toBe(false);
  });

  it("VENCIDA com período recente (dentro da tolerância) continua bloqueada", () => {
    // Caso de regressão: a tela /assinatura usava hasActiveAccess direto e
    // mostrava a assinatura como ativa durante a carência, enquanto login,
    // painel e módulos já estavam bloqueados.
    expect(hasModuleAccess({ status: "VENCIDA", currentPeriodEnd: twoDaysAgo }, now, 5)).toBe(false);
  });
});

describe("isRecurringActive", () => {
  const base: RecurringStateSnapshot = {
    billingMode: "CARD_RECURRING",
    providerPreapprovalId: "pre_1",
    providerStatus: "authorized",
  };

  it("exige modo cartão, id e autorização no provedor", () => {
    expect(isRecurringActive(base)).toBe(true);
    expect(isRecurringActive({ ...base, providerStatus: "AUTHORIZED" })).toBe(true);
  });

  it("recusa quando falta qualquer peça", () => {
    expect(isRecurringActive(null)).toBe(false);
    expect(isRecurringActive(undefined)).toBe(false);
    expect(isRecurringActive({ ...base, billingMode: "PIX_MANUAL" })).toBe(false);
    expect(isRecurringActive({ ...base, providerPreapprovalId: null })).toBe(false);
    expect(isRecurringActive({ ...base, providerStatus: "paused" })).toBe(false);
    expect(isRecurringActive({ ...base, providerStatus: null })).toBe(false);
  });
});

describe("exclusividade de modo", () => {
  const recurring: RecurringStateSnapshot = {
    billingMode: "CARD_RECURRING",
    providerPreapprovalId: "pre_1",
    providerStatus: "authorized",
  };
  const cancelled: RecurringStateSnapshot = { ...recurring, providerStatus: "cancelled" };

  it("Pix só é permitido sem recorrência autorizada", () => {
    expect(canStartPix(null)).toBe(true);
    expect(canStartPix({ billingMode: "PIX_MANUAL", providerPreapprovalId: null, providerStatus: null })).toBe(true);
    expect(canStartPix(recurring)).toBe(false);
    expect(canStartPix(cancelled)).toBe(true);
  });

  it("não cria uma segunda recorrência enquanto a primeira está ativa", () => {
    expect(canStartRecurring(null)).toBe(true);
    expect(canStartRecurring(recurring)).toBe(false);
    expect(canStartRecurring(cancelled)).toBe(true);
  });
});

describe("shouldCancelImmediately", () => {
  const now = utc(2026, 12, 13);

  it("só encerra a assinatura quando o período já venceu", () => {
    expect(shouldCancelImmediately(utc(2027, 1, 12), now)).toBe(false);
    expect(shouldCancelImmediately(utc(2026, 12, 1), now)).toBe(true);
    expect(shouldCancelImmediately(now, now)).toBe(true);
    expect(shouldCancelImmediately(null, now)).toBe(true);
  });
});

describe("resolveNextChargeAt", () => {
  it("prefere a data informada pelo provedor", () => {
    expect(
      iso(resolveNextChargeAt(utc(2027, 1, 20), utc(2027, 1, 12))!),
    ).toBe("2027-01-20T12:00:00.000Z");
  });

  it("cai para o fim do período quando o provedor não informa", () => {
    expect(iso(resolveNextChargeAt(null, utc(2027, 1, 12))!)).toBe("2027-01-12T12:00:00.000Z");
    expect(iso(resolveNextChargeAt(undefined, utc(2027, 1, 12))!)).toBe("2027-01-12T12:00:00.000Z");
  });

  it("ignora data inválida em vez de exibir algo quebrado", () => {
    expect(iso(resolveNextChargeAt("data-invalida", utc(2027, 1, 12))!)).toBe(
      "2027-01-12T12:00:00.000Z",
    );
  });

  it("devolve null quando não há nenhuma data", () => {
    expect(resolveNextChargeAt(null, null)).toBeNull();
    expect(resolveNextChargeAt(undefined, null)).toBeNull();
  });
});
