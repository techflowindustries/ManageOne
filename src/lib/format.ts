import { fromZonedTime } from "date-fns-tz";
import { DEFAULT_TIMEZONE } from "@/lib/config";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

export function formatCurrency(cents: number | null | undefined): string {
  return brl.format((cents ?? 0) / 100);
}

export function formatCentsInput(cents: number | null | undefined): string {
  return ((cents ?? 0) / 100).toFixed(2).replace(".", ",");
}

/** Converte "1.234,56", "1234,56" ou "1234.56" em centavos. */
export function parseCents(value: string | null | undefined): number | null {
  if (!value) return null;
  const clean = value.replace(/[^\d,.-]/g, "").trim();
  if (!clean) return null;
  let normalized = clean;
  if (clean.includes(",")) {
    normalized = clean.replace(/\./g, "").replace(",", ".");
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

/**
 * Converte um valor monetário opcional em centavos recusando negativos.
 * Campo vazio vale 0; texto que não é número válido retorna null.
 */
export function parseMoneyCents(value: string | null | undefined): number | null {
  if (!value || value.trim() === "") return 0;
  const cents = parseCents(value);
  if (cents === null || cents < 0) return null;
  return cents;
}

export function parseQuantity(value: string | null | undefined): number | null {
  if (!value) return null;
  const clean = value.replace(/[^\d,.-]/g, "").trim();
  if (!clean) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatQuantity(value: number | string | { toString(): string } | null | undefined): string {
  if (value === null || value === undefined) return "0";
  return decimal.format(Number(value));
}

const dateFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: DEFAULT_TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const dateShortFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: DEFAULT_TIMEZONE,
  day: "2-digit",
  month: "short",
});

const timeFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: DEFAULT_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
});

const dateTimeFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: DEFAULT_TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const weekdayFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: DEFAULT_TIMEZONE,
  weekday: "long",
});

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return dateFmt.format(new Date(date));
}

export function formatDateShort(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return dateShortFmt.format(new Date(date)).replace(".", "");
}

export function formatTime(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return timeFmt.format(new Date(date));
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return dateTimeFmt.format(new Date(date));
}

export function formatWeekday(date: Date | string): string {
  return weekdayFmt.format(new Date(date));
}

/** yyyy-MM-dd no fuso da empresa. */
export function toDateKey(date: Date | string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(date));
  return parts;
}

/** "2026-12-12" + "09:30" no fuso da empresa -> Date UTC. */
export function zonedDateTimeToUtc(dateKey: string, time = "00:00"): Date {
  return fromZonedTime(`${dateKey}T${time.length === 5 ? time : "00:00"}:00`, DEFAULT_TIMEZONE);
}

export function monthKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TIMEZONE, year: "numeric", month: "2-digit" }).format(date);
}

export function monthLabel(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: DEFAULT_TIMEZONE, month: "long", year: "numeric" }).format(date);
}

export function daysBetween(from: Date | string, to: Date | string = new Date()): number {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  return Math.floor((b - a) / 86_400_000);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function relativeTime(date: Date | string): string {
  const diff = Date.now() - new Date(date).getTime();
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days === 1) return "ontem";
  if (days < 30) return `há ${days} dias`;
  return formatDate(date);
}

export function truncate(value: string, max = 80): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function slugNumber(value: number, prefix: string): string {
  return `${prefix}-${String(value).padStart(4, "0")}`;
}
