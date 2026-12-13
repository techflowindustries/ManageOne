import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
  breadcrumb,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  breadcrumb?: { href: string; label: string }[];
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        {breadcrumb?.length ? (
          <nav aria-label="Trilha de navegação" className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
            {breadcrumb.map((item, index) => (
              <span key={item.href} className="flex items-center gap-1.5">
                {index > 0 ? <span aria-hidden>/</span> : null}
                <a href={item.href} className="hover:text-ink">
                  {item.label}
                </a>
              </span>
            ))}
          </nav>
        ) : null}
        <h1 className="truncate text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = "neutral",
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "neutral" | "brand" | "success" | "warning" | "danger";
  icon?: ReactNode;
}) {
  const toneClass = {
    neutral: "text-ink",
    brand: "text-brand-strong",
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
  }[tone];

  return (
    <div className="rounded-card border border-line bg-white px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">{label}</p>
        {icon ? <span className="text-muted">{icon}</span> : null}
      </div>
      <p className={cn("mt-1.5 text-[20px] font-semibold leading-none tabular-nums", toneClass)}>{value}</p>
      {hint ? <p className="mt-1 text-[10.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

export function SectionCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-card border border-line bg-white shadow-card", className)}>
      {title || actions ? (
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3.5">
          <div>
            {title ? <h2 className="text-[14px] font-semibold text-ink">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-[11.5px] text-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
