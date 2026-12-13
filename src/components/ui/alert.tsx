import { cn } from "@/lib/cn";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";

const styles = {
  info: { wrap: "border-[#cfe0fb] bg-[#f2f7fe] text-[#173e78]", icon: Info, iconColor: "text-brand" },
  success: { wrap: "border-[#c9ecdd] bg-success-soft text-[#0a5c40]", icon: CheckCircle2, iconColor: "text-success" },
  warning: { wrap: "border-[#f5e3c6] bg-warning-soft text-[#7a4807]", icon: AlertTriangle, iconColor: "text-warning" },
  danger: { wrap: "border-[#f8d5d1] bg-danger-soft text-[#8d231b]", icon: XCircle, iconColor: "text-danger" },
} as const;

export function Alert({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: keyof typeof styles;
  title?: string;
  children?: ReactNode;
  className?: string;
}) {
  const style = styles[tone];
  const Icon = style.icon;
  return (
    <div className={cn("flex gap-3 rounded-lg border px-3.5 py-3", style.wrap, className)} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={16} className={cn("mt-0.5 shrink-0", style.iconColor)} aria-hidden />
      <div className="text-[13px] leading-relaxed">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title && "mt-0.5")}>{children}</div> : null}
      </div>
    </div>
  );
}
