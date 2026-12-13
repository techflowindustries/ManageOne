import { cn } from "@/lib/cn";
import { formatCurrency } from "@/lib/format";

export function RevenueBars({
  data,
  className,
}: {
  data: { key: string; label: string; cents: number }[];
  className?: string;
}) {
  const max = Math.max(...data.map((item) => item.cents), 1);
  const summary = data.map((item) => `${item.label}: ${formatCurrency(item.cents)}`).join("; ");

  return (
    <div className={cn("scrollbar-thin w-full overflow-x-auto", className)}>
      <div
        className="flex h-40 w-full items-end gap-2"
        role="img"
        aria-label={`Faturamento registrado nos últimos ${data.length} meses. ${summary}`}
      >
        {data.map((item) => {
          const height = item.cents === 0 ? 2 : Math.max(6, Math.round((item.cents / max) * 100));
          return (
            <div key={item.key} className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
              <span className="whitespace-nowrap text-[9.5px] font-medium tabular-nums text-muted transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                {formatCurrency(item.cents)}
              </span>
              <div
                className="w-full max-w-9 rounded-t-[3px] bg-brand/15 transition-colors group-hover:bg-brand/25"
                style={{ height: `${height}%` }}
                title={`${item.label}: ${formatCurrency(item.cents)}`}
              >
                <div className="h-full w-full rounded-t-[3px] bg-brand/70" style={{ height: "38%" }} />
              </div>
              <span className="text-[10px] text-muted">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HorizontalBars({
  data,
  className,
}: {
  data: { label: string; value: number; tone?: "brand" | "success" | "warning" | "danger" | "neutral" }[];
  className?: string;
}) {
  const max = Math.max(...data.map((item) => item.value), 1);
  const colors: Record<string, string> = {
    brand: "bg-brand/70",
    success: "bg-success/70",
    warning: "bg-warning/70",
    danger: "bg-danger/70",
    neutral: "bg-slate-300",
  };

  return (
    <div className={cn("space-y-2.5", className)}>
      {data.map((item) => (
        <div key={item.label} role="img" aria-label={`${item.label}: ${item.value}`}>
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-slate-600">{item.label}</span>
            <span className="font-medium tabular-nums text-ink">{item.value}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#eef2f8]">
            <div
              className={cn("h-full rounded-full", colors[item.tone ?? "brand"])}
              style={{ width: `${Math.round((item.value / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
