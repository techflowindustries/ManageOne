/**
 * TaskScheduler — Cálculo de recorrência persistente e controle de concorrência (Etapa 3).
 *
 * Sem timers em memória: toda recorrência é persistida em `AutonomousSchedule`
 * e disparada via cron seguro (`/api/cron/autonomous`) ou execução manual autorizada.
 */
import type { AutonomousScheduleFrequency } from "@/lib/ai/autonomous/types";

const DAY_MS = 86_400_000;

/**
 * Calcula a próxima data de execução (`nextRunAt`) de forma determinística.
 * Retorna `null` se for `ONCE` já executada, se atingiu `maxRuns` ou se passou de `endsAt`.
 */
export function computeNextRunAt(input: {
  frequency: AutonomousScheduleFrequency;
  from: Date;
  startsAt?: Date;
  endsAt?: Date | null;
  runCount?: number;
  maxRuns?: number | null;
  isInitial?: boolean;
}): Date | null {
  const runCount = input.runCount ?? 0;
  if (input.maxRuns !== null && input.maxRuns !== undefined && runCount >= input.maxRuns) {
    return null;
  }

  let candidate: Date;

  if (input.isInitial) {
    const start = input.startsAt ?? input.from;
    candidate = start.getTime() > input.from.getTime() ? start : input.from;
  } else {
    if (input.frequency === "ONCE") {
      return null;
    }
    if (input.frequency === "DAILY") {
      candidate = new Date(input.from.getTime() + DAY_MS);
    } else if (input.frequency === "WEEKLY") {
      candidate = new Date(input.from.getTime() + 7 * DAY_MS);
    } else {
      // MONTHLY: avança 1 mês preservando dia/hora em UTC
      const next = new Date(input.from.getTime());
      next.setUTCMonth(next.getUTCMonth() + 1);
      candidate = next;
    }
  }

  if (input.endsAt && candidate.getTime() > input.endsAt.getTime()) {
    return null;
  }

  return candidate;
}

/**
 * Gera chave determinística de idempotência para uma execução agendada na janela
 * de 5 minutos, impedindo duplicação caso o cron dispare duas vezes próximas.
 */
export function buildScheduleIdempotencyKey(scheduleId: string, now: Date): string {
  const bucket = Math.floor(now.getTime() / (5 * 60_000));
  return `schedule:${scheduleId}:${bucket}`;
}
