/**
 * TaskScheduler — Cálculo de recorrência persistente com Timezone IANA real e DST (Etapa 3).
 *
 * Sem timers em memória: toda recorrência é persistida em `AutonomousSchedule`,
 * armazenada e comparada em UTC, mas calculada no fuso horário IANA configurado
 * preservando a hora local definida pelo usuário.
 *
 * Política determinística para transições de horário de verão (DST):
 * - Horário ambíguo (fall-back, quando o relógio recua e o mesmo horário local ocorre 2x):
 *   seleciona sempre a PRIMEIRA ocorrência cronológica (offset pré-transição), evitando
 *   disparo duplicado na mesma noite.
 * - Horário inexistente (spring-forward, quando o relógio avança e o horário local é pulado):
 *   resolve determinísticamente usando o offset pré-transição, resultando no primeiro
 *   horário local válido equivalente após o salto (ex.: 02:30 inexistente -> 03:30 pós-salto).
 */
import type { AutonomousScheduleFrequency } from "@/lib/ai/autonomous/types";

export const DEFAULT_SCHEDULE_TIMEZONE = "America/Sao_Paulo";

type LocalDateTimeParts = {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
};

/**
 * Valida se a string é um identificador IANA de timezone reconhecido pelo runtime.
 */
export function isValidIanaTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  const trimmed = timeZone.trim();
  if (!trimmed || trimmed.length > 64 || /\s/.test(trimmed)) return false;
  // Rejeita offsets numéricos puros ou strings arbitrárias; aceita UTC e identificadores Area/Location.
  if (trimmed !== "UTC" && !trimmed.includes("/")) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function getZonedParts(date: Date, timeZone: string): LocalDateTimeParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const num = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);

  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour: num("hour") % 24,
    minute: num("minute"),
    second: num("second"),
  };
}

function getTimeZoneOffsetMs(utcDate: Date, timeZone: string): number {
  const p = getZonedParts(utcDate, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncatedUtc = Math.floor(utcDate.getTime() / 1000) * 1000;
  return asUtc - truncatedUtc;
}

function sameLocalDateTime(a: LocalDateTimeParts, b: LocalDateTimeParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

/**
 * Converte data/hora local no timezone IANA informado para instante absoluto UTC,
 * aplicando a política determinística de DST documentada no cabeçalho deste módulo.
 */
export function zonedLocalToUtc(local: LocalDateTimeParts, timeZone: string): Date {
  const guessMs = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );

  // Sondamos offsets antes, no ponto e depois para capturar qualquer transição de DST (±2h).
  const probeOffsets = [
    getTimeZoneOffsetMs(new Date(guessMs - 7_200_000), timeZone),
    getTimeZoneOffsetMs(new Date(guessMs - 3_600_000), timeZone),
    getTimeZoneOffsetMs(new Date(guessMs), timeZone),
    getTimeZoneOffsetMs(new Date(guessMs + 3_600_000), timeZone),
    getTimeZoneOffsetMs(new Date(guessMs + 7_200_000), timeZone),
  ];

  const uniqueCandidates = Array.from(new Set(probeOffsets.map((off) => guessMs - off))).sort(
    (a, b) => a - b,
  );

  // 1) Procura correspondência exata; se houver 2 (fall-back ambíguo), retorna a primeira (menor UTC).
  for (const candMs of uniqueCandidates) {
    const candDate = new Date(candMs);
    const check = getZonedParts(candDate, timeZone);
    if (sameLocalDateTime(check, local)) {
      return candDate;
    }
  }

  // 2) Horário inexistente (spring-forward gap): aplica o offset pré-transição,
  //    avançando determinísticamente para o horário equivalente pós-salto.
  const preTransitionOffset = getTimeZoneOffsetMs(new Date(guessMs - 7_200_000), timeZone);
  return new Date(guessMs - preTransitionOffset);
}

function localDayNumber(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function localCandidateAt(
  anchor: LocalDateTimeParts,
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  return zonedLocalToUtc(
    {
      year,
      month,
      day,
      hour: anchor.hour,
      minute: anchor.minute,
      second: anchor.second,
    },
    timeZone,
  );
}

/**
 * Calcula a próxima data absoluta (UTC) de execução preservando a hora local no
 * timezone IANA configurado.
 *
 * - Lança erro se o timezone IANA for inválido.
 * - Retorna `null` para `ONCE` já executada, quando atinge `maxRuns` ou ultrapassa `endsAt`.
 * - Para recorrências após a primeira execução, ancora na hora local de `anchorDate`
 *   (ex.: `startsAt` ou `nextRunAt` anterior) e avança até ser estritamente posterior a `from`.
 */
export function computeNextRunAt(input: {
  frequency: AutonomousScheduleFrequency;
  from: Date;
  timezone?: string;
  startsAt?: Date;
  endsAt?: Date | null;
  runCount?: number;
  maxRuns?: number | null;
  isInitial?: boolean;
}): Date | null {
  const timeZone = input.timezone ?? DEFAULT_SCHEDULE_TIMEZONE;
  if (!isValidIanaTimeZone(timeZone)) {
    throw new Error(`Timezone IANA inválido: "${timeZone}".`);
  }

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

    // Preserva permanentemente a âncora original (`startsAt` ou, na ausência, `from`):
    // dia do mês, hora local e timezone IANA do agendamento. Nunca recalcula o dia-base
    // a partir do dia de `input.from` (que pode ter sido ajustado em mês curto, ex.: 31 -> 28).
    const anchorLocal = getZonedParts(input.startsAt ?? input.from, timeZone);
    const fromLocal = getZonedParts(input.from, timeZone);
    const MAX_GUARD = 1200;

    // Avança a partir da âncora até obter o primeiro instante estritamente posterior a `from`.
    // As sondas de offset em `zonedLocalToUtc` preservam a política determinística de DST.
    let guard = 0;
    if (input.frequency === "DAILY" || input.frequency === "WEEKLY") {
      const stepDays = input.frequency === "DAILY" ? 1 : 7;
      const diffDays =
        localDayNumber(fromLocal.year, fromLocal.month, fromLocal.day) -
        localDayNumber(anchorLocal.year, anchorLocal.month, anchorLocal.day);
      let stepIndex = Math.max(1, Math.floor(diffDays / stepDays));

      do {
        const cal = new Date(
          Date.UTC(anchorLocal.year, anchorLocal.month - 1, anchorLocal.day + stepIndex * stepDays),
        );
        candidate = localCandidateAt(
          anchorLocal,
          cal.getUTCFullYear(),
          cal.getUTCMonth() + 1,
          cal.getUTCDate(),
          timeZone,
        );
        stepIndex += 1;
        guard += 1;
      } while (candidate.getTime() <= input.from.getTime() && guard < MAX_GUARD);
    } else {
      const monthDiff =
        (fromLocal.year - anchorLocal.year) * 12 + (fromLocal.month - anchorLocal.month);
      let monthStep = Math.max(1, monthDiff);

      do {
        const totalMonths = anchorLocal.year * 12 + (anchorLocal.month - 1) + monthStep;
        const targetYear = Math.floor(totalMonths / 12);
        const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
        // Último dia do mês alvo (dia 0 do mês seguinte)
        const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
        // Preserva o dia original da âncora (ex.: 31 -> 28 em fev; volta a 31 em mar).
        const day = Math.min(anchorLocal.day, lastDayOfTargetMonth);
        candidate = localCandidateAt(anchorLocal, targetYear, targetMonth, day, timeZone);
        monthStep += 1;
        guard += 1;
      } while (candidate.getTime() <= input.from.getTime() && guard < MAX_GUARD);
    }
  }

  if (input.endsAt && candidate.getTime() > input.endsAt.getTime()) {
    return null;
  }

  return candidate;
}

/**
 * Gera chave determinística de idempotência para uma ocorrência agendada.
 * Quando `scheduledFor` (o `nextRunAt` persistido em UTC) é fornecido, a chave é
 * vinculada à ocorrência exata (minuto UTC), evitando duplicidade em reexecuções do cron
 * ou durante transições de horário de verão (DST).
 */
export function buildScheduleIdempotencyKey(
  scheduleId: string,
  scheduledFor: Date,
): string {
  const bucket = Math.floor(scheduledFor.getTime() / (5 * 60_000));
  return `schedule:${scheduleId}:${bucket}`;
}
