/**
 * Intervalo de datas dos relatórios (puro, sem banco) para poder ser testado.
 * Os limites são calculados no fuso America/Sao_Paulo.
 */
export type ReportRange = { from: Date; to: Date; label: string; preset: string };

const TZ = "America/Sao_Paulo";

export function resolveRange(presetRaw: string | undefined, now: Date = new Date()): ReportRange {
  const preset = presetRaw === "30" || presetRaw === "90" || presetRaw === "ano" ? presetRaw : "mes";
  let from: Date;
  let label: string;

  if (preset === "30") {
    from = new Date(now.getTime() - 30 * 86_400_000);
    label = "Últimos 30 dias";
  } else if (preset === "90") {
    from = new Date(now.getTime() - 90 * 86_400_000);
    label = "Últimos 90 dias";
  } else if (preset === "ano") {
    from = new Date(`${now.getFullYear()}-01-01T00:00:00-03:00`);
    label = `Ano ${now.getFullYear()}`;
  } else {
    const key = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
    }).format(now);
    from = new Date(`${key}-01T00:00:00-03:00`);
    label = "Mês atual";
  }

  return { from, to: now, label, preset };
}
