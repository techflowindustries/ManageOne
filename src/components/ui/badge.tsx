import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

export type Tone = "navy" | "brand" | "neutral" | "success" | "warning" | "danger" | "accent";

const tones: Record<Tone, string> = {
  navy: "bg-[#eef2f8] text-navy ring-[#dbe4f0]",
  brand: "bg-brand-soft text-brand-strong ring-[#d5e0fb]",
  neutral: "bg-surface text-muted ring-line",
  success: "bg-success-soft text-success ring-[#c9ecdd]",
  warning: "bg-warning-soft text-warning ring-[#f5e3c6]",
  danger: "bg-danger-soft text-danger ring-[#f8d5d1]",
  accent: "bg-accent-soft text-accent ring-[#f7ddcc]",
};

export function Badge({
  tone = "neutral",
  className,
  children,
  dot = false,
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold leading-none ring-1 ring-inset",
        tones[tone],
        className,
      )}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" aria-hidden /> : null}
      {children}
    </span>
  );
}
