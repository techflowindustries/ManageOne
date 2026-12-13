import "server-only";
import { DEFAULT_TIMEZONE } from "@/lib/config";

export type CalendarView = "dia" | "semana" | "mes";

export function isValidDateKey(key: string | undefined): key is string {
  return Boolean(key && /^\d{4}-\d{2}-\d{2}$/.test(key) && !Number.isNaN(Date.parse(`${key}T00:00:00Z`)));
}

export function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function parseDateKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
}

export function formatDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDaysKey(key: string, days: number): string {
  const date = parseDateKey(key);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateKey(date);
}

/** Segunda-feira da semana da data informada. */
export function startOfWeekKey(key: string): string {
  const date = parseDateKey(key);
  const weekday = date.getUTCDay(); // 0 = domingo
  const diff = weekday === 0 ? -6 : 1 - weekday;
  date.setUTCDate(date.getUTCDate() + diff);
  return formatDateKey(date);
}

export function weekDays(key: string): string[] {
  const start = startOfWeekKey(key);
  return Array.from({ length: 7 }, (_, index) => addDaysKey(start, index));
}

export function monthMatrix(key: string): string[][] {
  const date = parseDateKey(key);
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const start = startOfWeekKey(formatDateKey(first));
  const weeks: string[][] = [];
  let cursor = start;

  for (let week = 0; week < 6; week += 1) {
    const days: string[] = [];
    for (let day = 0; day < 7; day += 1) {
      days.push(cursor);
      cursor = addDaysKey(cursor, 1);
    }
    weeks.push(days);
    if (week >= 3 && parseDateKey(days[6]!).getUTCMonth() !== first.getUTCMonth()) break;
  }

  return weeks;
}

export function monthRangeKeys(key: string): { start: string; end: string } {
  const [year, month] = key.split("-").map(Number);
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  return { start, end: `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}` };
}

export function shiftMonthKey(key: string, months: number): string {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year!, (month ?? 1) - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** Slots de 30 minutos entre 08:00 e 18:00 (horário de exibição). */
export function defaultSlots(): string[] {
  const slots: string[] = [];
  for (let minutes = 8 * 60; minutes < 18 * 60; minutes += 30) {
    const hour = Math.floor(minutes / 60);
    const minute = minutes % 60;
    slots.push(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  }
  return slots;
}
