import { cn } from "@/lib/cn";

type LogoProps = {
  className?: string;
  variant?: "dark" | "light";
  showTagline?: boolean;
  size?: "sm" | "md" | "lg";
};

const sizeMap = {
  sm: { box: "h-8 w-8", text: "text-[15px]", ring: "h-8 w-8" },
  md: { box: "h-9 w-9", text: "text-[17px]", ring: "h-9 w-9" },
  lg: { box: "h-11 w-11", text: "text-[21px]", ring: "h-11 w-11" },
};

/**
 * Marca ManageOne: anel aberto com um ponto laranja representando
 * o próximo passo da operação.
 */
export function Logo({ className, variant = "dark", showTagline = false, size = "md" }: LogoProps) {
  const s = sizeMap[size];
  const textColor = variant === "light" ? "text-white" : "text-ink";
  const accentColor = variant === "light" ? "text-white/60" : "text-muted";

  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className={cn("relative shrink-0", s.box)} aria-hidden="true">
        <svg viewBox="0 0 40 40" className={cn("absolute inset-0", s.ring)} fill="none">
          <circle
            cx="20"
            cy="20"
            r="16.5"
            stroke={variant === "light" ? "#FFFFFF" : "#10294D"}
            strokeOpacity={variant === "light" ? 0.28 : 0.18}
            strokeWidth="3"
          />
          <path
            d="M20 3.5a16.5 16.5 0 0 1 14.3 8.2"
            stroke={variant === "light" ? "#FFFFFF" : "#1F5AE0"}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M20 36.5a16.5 16.5 0 0 1-14.3-8.2"
            stroke={variant === "light" ? "#FFFFFF" : "#1F5AE0"}
            strokeWidth="3"
            strokeLinecap="round"
            strokeOpacity={0.45}
          />
          <circle cx="33.6" cy="14.5" r="3.2" fill="#E0703A" />
        </svg>
      </span>
      <span className="flex flex-col leading-none">
        <span className={cn("font-semibold tracking-tight", s.text, textColor)}>
          Manage<span className="font-light">One</span>
        </span>
        {showTagline ? (
          <span className={cn("mt-1 text-[10.5px] font-medium uppercase tracking-[0.16em]", accentColor)}>
            Gestão empresarial
          </span>
        ) : null}
      </span>
    </span>
  );
}
