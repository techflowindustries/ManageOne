import { describe, expect, it } from "vitest";
import { canTransitionAppointmentStatus, isAppointmentReopen } from "@/lib/appointment-status";
import { MAX_PAGE, parsePage, sanitizeSearch } from "@/lib/pagination";
import { isUniqueConstraintError } from "@/lib/prisma-errors";

describe("transições de status de agendamento", () => {
  it("permite confirmar e concluir um agendamento ativo por funcionário", () => {
    expect(canTransitionAppointmentStatus({ from: "AGENDADO", to: "CONFIRMADO", isManager: false }).ok).toBe(true);
    expect(canTransitionAppointmentStatus({ from: "AGENDADO", to: "CONCLUIDO", isManager: false }).ok).toBe(true);
    expect(canTransitionAppointmentStatus({ from: "CONFIRMADO", to: "CONCLUIDO", isManager: false }).ok).toBe(true);
  });

  it("reserva cancelar e registrar falta para gestor", () => {
    expect(canTransitionAppointmentStatus({ from: "AGENDADO", to: "CANCELADO", isManager: false }).ok).toBe(false);
    expect(canTransitionAppointmentStatus({ from: "CONFIRMADO", to: "NAO_COMPARECEU", isManager: false }).ok).toBe(false);
    expect(canTransitionAppointmentStatus({ from: "AGENDADO", to: "CANCELADO", isManager: true }).ok).toBe(true);
    expect(canTransitionAppointmentStatus({ from: "CONFIRMADO", to: "NAO_COMPARECEU", isManager: true }).ok).toBe(true);
  });

  it("não permite pular direto de cancelado para concluído", () => {
    expect(canTransitionAppointmentStatus({ from: "CANCELADO", to: "CONCLUIDO", isManager: true }).ok).toBe(false);
    expect(canTransitionAppointmentStatus({ from: "NAO_COMPARECEU", to: "CONCLUIDO", isManager: true }).ok).toBe(false);
  });

  it("só gestor reabre um agendamento encerrado", () => {
    expect(isAppointmentReopen("CONCLUIDO", "CONFIRMADO")).toBe(true);
    expect(canTransitionAppointmentStatus({ from: "CONCLUIDO", to: "CONFIRMADO", isManager: false }).ok).toBe(false);
    expect(canTransitionAppointmentStatus({ from: "CONCLUIDO", to: "CONFIRMADO", isManager: true }).ok).toBe(true);
    expect(canTransitionAppointmentStatus({ from: "CANCELADO", to: "AGENDADO", isManager: true }).ok).toBe(true);
    expect(canTransitionAppointmentStatus({ from: "NAO_COMPARECEU", to: "AGENDADO", isManager: true }).ok).toBe(true);
  });

  it("rejeita repetição do status atual", () => {
    expect(canTransitionAppointmentStatus({ from: "AGENDADO", to: "AGENDADO", isManager: true }).ok).toBe(false);
  });
});

describe("paginação e busca", () => {
  it("limita a página ao teto para não estourar o skip", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-5")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("3")).toBe(3);
    expect(parsePage("1000000000")).toBe(MAX_PAGE);
    expect(parsePage("2.9")).toBe(2);
  });

  it("trunca o termo de busca", () => {
    expect(sanitizeSearch("  abc  ")).toBe("abc");
    expect(sanitizeSearch("x".repeat(500))).toHaveLength(100);
    expect(sanitizeSearch(undefined)).toBe("");
  });
});

describe("isUniqueConstraintError", () => {
  it("reconhece P2002 e ignora outros erros", () => {
    expect(isUniqueConstraintError({ code: "P2002" })).toBe(true);
    expect(isUniqueConstraintError({ code: "P2025" })).toBe(false);
    expect(isUniqueConstraintError(new Error("P2002"))).toBe(false);
    expect(isUniqueConstraintError(null)).toBe(false);
    expect(isUniqueConstraintError("P2002")).toBe(false);
  });
});
