import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

function buildHref(basePath: string, params: Record<string, string | undefined>, page: number): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && key !== "page") search.set(key, value);
  }
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function Pagination({
  page,
  pageSize,
  total,
  basePath,
  params,
}: {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
  params: Record<string, string | undefined>;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-col items-center justify-between gap-2 border-t border-line px-4 py-3 sm:flex-row">
      <p className="text-[11.5px] text-muted">
        Exibindo <span className="font-medium text-ink">{from}</span>–<span className="font-medium text-ink">{to}</span> de{" "}
        <span className="font-medium text-ink">{total}</span>
      </p>
      <nav aria-label="Paginação" className="flex items-center gap-1">
        <PageLink
          href={buildHref(basePath, params, Math.max(1, page - 1))}
          disabled={page <= 1}
          label="Página anterior"
        >
          <ChevronLeft size={14} aria-hidden />
        </PageLink>
        <span className="px-2 text-[11.5px] text-muted">
          {page} / {totalPages}
        </span>
        <PageLink
          href={buildHref(basePath, params, Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          label="Próxima página"
        >
          <ChevronRight size={14} aria-hidden />
        </PageLink>
      </nav>
    </div>
  );
}

function PageLink({
  href,
  disabled,
  label,
  children,
}: {
  href: string;
  disabled: boolean;
  label: string;
  children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line text-[#c3cddb]" aria-disabled>
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn("flex h-7 w-7 items-center justify-center rounded-md border border-line text-slate-600 hover:bg-surface hover:text-ink")}
    >
      {children}
    </Link>
  );
}
