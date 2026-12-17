"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  BarChart3,
  Bell,
  BellRing,
  Boxes,
  BrainCircuit,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  CreditCard,
  FileText,
  FolderOpen,
  IdCard,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Target,
  UserCog,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/cn";
import { normalizeHexColor, readableTextOn } from "@/lib/color";
import { initials } from "@/lib/format";
import { navigation } from "@/lib/navigation";

const icons: Record<string, LucideIcon> = {
  LayoutDashboard,
  Sparkles,
  Zap,
  BrainCircuit,
  BarChart3,
  CalendarDays,
  FileText,
  Users,
  Boxes,
  ClipboardList,
  BellRing,
  Inbox,
  UserCog,
  Settings,
  CreditCard,
  LifeBuoy,
  Wallet,
  Target,
  ShoppingCart,
  FolderOpen,
  IdCard,
  MessageCircle,
};

export type ShellUser = {
  name: string;
  email: string;
  roleLabel: string;
  isPlatformAdmin: boolean;
};

export type ShellCompany = {
  id: string;
  name: string;
  businessType: string;
  brandColor?: string | null;
  unitName?: string | null;
};

export type ShellSubscription = {
  status: string;
  statusLabel: string;
  active: boolean;
  daysLeft: number | null;
};

export type ShellBadges = {
  appointments: number;
  quotes: number;
  stock: number;
  orders: number;
  reminders: number;
  ia: number;
};

const badgeLabels: Record<keyof ShellBadges, string> = {
  appointments: "agendamentos hoje",
  quotes: "orçamentos pendentes",
  stock: "produtos em alerta",
  orders: "ordens abertas",
  reminders: "lembretes pendentes",
  ia: "",
};

export function AppShell({
  user,
  company,
  subscription,
  allowedModules,
  badges,
  unreadNotifications,
  children,
  logoutAction,
  currentPath,
}: {
  user: ShellUser;
  company: ShellCompany;
  subscription: ShellSubscription | null;
  allowedModules: string[];
  badges: ShellBadges;
  unreadNotifications: number;
  children: React.ReactNode;
  logoutAction: () => Promise<void>;
  currentPath: string;
}) {
  const pathname = usePathname() || currentPath;
  const brandColor = normalizeHexColor(company.brandColor);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const drawerRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMobileOpen(false);
    setUserOpen(false);
  }, [pathname]);

  // Menu mobile: trava a rolagem do fundo, move o foco para dentro do painel,
  // fecha com Escape e prende o Tab entre os links (o fundo fica inacessível).
  useEffect(() => {
    if (!mobileOpen) return;
    const menuButton = menuButtonRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusable = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [],
      );

    focusable()[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = focusable();
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      menuButton?.focus();
    };
  }, [mobileOpen]);

  const groups = navigation
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.module || allowedModules.includes(item.module)),
    }))
    .filter((group) => group.items.length > 0);

  const currentTitle =
    groups.flatMap((group) => group.items).find((item) => (item.exact ? pathname === item.href : pathname.startsWith(item.href)))
      ?.label ?? "Painel";

  function logout() {
    startTransition(async () => {
      await logoutAction();
    });
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
        <Link href="/painel" aria-label="ManageOne — painel">
          <Logo variant="light" size="sm" />
        </Link>
        <button
          type="button"
          className="flex h-8 w-8 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Fechar menu"
        >
          <X size={17} aria-hidden />
        </button>
      </div>

      <div className="border-b border-white/8 px-4 py-3">
        <Link
          href="/configuracoes"
          className="flex items-center gap-2.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-white/5"
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white/10 text-[11px] font-semibold text-white"
            style={brandColor ? { backgroundColor: brandColor, color: readableTextOn(brandColor) } : undefined}
          >
            {initials(company.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-white">{company.name}</span>
            <span className="block truncate text-[10.5px] text-white/40">
              {company.businessType}
              {company.unitName ? ` · ${company.unitName}` : ""}
            </span>
          </span>
        </Link>
      </div>

      <nav aria-label="Menu da empresa" className="scrollbar-thin flex-1 overflow-y-auto px-2.5 py-4">
        {groups.map((group) => (
          <div key={group.title} className="mb-5">
            <p className="px-2.5 pb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-white/30">
              {group.title}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = icons[item.icon] ?? LayoutDashboard;
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                const count = item.badge ? badges[item.badge] : 0;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[12.5px] transition-colors",
                        active
                          ? "bg-white/[0.11] font-medium text-white"
                          : "text-white/60 hover:bg-white/[0.06] hover:text-white",
                      )}
                    >
                      <Icon
                        size={15}
                        strokeWidth={1.8}
                        className={cn(active ? "text-white" : "text-white/45 group-hover:text-white/80")}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {count > 0 ? (
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                            item.badge === "stock" || item.badge === "orders"
                              ? "bg-accent/20 text-accent"
                              : "bg-white/10 text-white/70",
                          )}
                          title={`${count} ${badgeLabels[item.badge!]}`}
                        >
                          {count > 99 ? "99+" : count}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3">
        {subscription ? (
          <Link
            href="/assinatura"
            className={cn(
              "mb-2 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[11px] transition-colors",
              subscription.active
                ? "border-white/10 bg-white/5 text-white/60 hover:bg-white/8"
                : "border-accent/30 bg-accent/10 text-accent hover:bg-accent/15",
            )}
          >
            <Zap size={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{subscription.active ? "Plano ativo" : subscription.statusLabel}</span>
              <span className="block truncate text-[9.5px] opacity-70">
                {subscription.daysLeft !== null
                  ? subscription.daysLeft >= 0
                    ? `Renova em ${subscription.daysLeft} dia${subscription.daysLeft === 1 ? "" : "s"}`
                    : "Vencimento ultrapassado"
                  : "ManageOne Completo"}
              </span>
            </span>
          </Link>
        ) : null}

        <div className="relative">
          <button
            type="button"
            onClick={() => setUserOpen((value) => !value)}
            aria-expanded={userOpen}
            className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-white/5"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-semibold text-white">
              {initials(user.name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11.5px] font-medium text-white">{user.name}</span>
              <span className="block truncate text-[9.5px] text-white/40">{user.roleLabel}</span>
            </span>
            <ChevronDown size={13} className={cn("text-white/40 transition-transform", userOpen && "rotate-180")} aria-hidden />
          </button>

          {userOpen ? (
            <div className="absolute bottom-full left-0 right-0 z-20 mb-1 overflow-hidden rounded-lg border border-white/10 bg-[#0c2038] shadow-xl">
              <p className="border-b border-white/8 px-3 py-2 text-[10px] text-white/40">{user.email}</p>
              <Link href="/configuracoes" className="flex items-center gap-2 px-3 py-2 text-[11.5px] text-white/70 hover:bg-white/5">
                <Settings size={13} aria-hidden /> Minha conta
              </Link>
              {user.isPlatformAdmin ? (
                <Link href="/admin" className="flex items-center gap-2 px-3 py-2 text-[11.5px] text-white/70 hover:bg-white/5">
                  <LayoutDashboard size={13} aria-hidden /> Administração global
                </Link>
              ) : null}
              <button
                type="button"
                onClick={logout}
                disabled={pending}
                className="flex w-full items-center gap-2 border-t border-white/8 px-3 py-2 text-left text-[11.5px] text-white/70 hover:bg-white/5 disabled:opacity-50"
              >
                <LogOut size={13} aria-hidden /> {pending ? "Saindo…" : "Sair"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-surface">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 bg-navy lg:block">{sidebar}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-ink/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
            tabIndex={-1}
          />
          <div
            ref={drawerRef}
            id="menu-mobile"
            role="dialog"
            aria-modal="true"
            aria-label="Menu de navegação"
            className="absolute inset-y-0 left-0 w-64 bg-navy shadow-2xl"
          >
            {sidebar}
          </div>
        </div>
      ) : null}

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur sm:px-6">
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink lg:hidden"
            aria-label="Abrir menu"
            aria-expanded={mobileOpen}
            aria-controls="menu-mobile"
          >
            <Menu size={17} aria-hidden />
          </button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink">{currentTitle}</p>
            <p className="hidden truncate text-[10.5px] text-muted sm:block">{company.name}</p>
          </div>

          <Link
            href="/clientes"
            className="hidden items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-[12px] text-muted transition-colors hover:border-[#cfd9e8] hover:text-ink md:flex"
          >
            <Search size={13} aria-hidden />
            Buscar clientes
          </Link>

          <Link
            href="/notificacoes"
            className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-line text-slate-600 transition-colors hover:bg-surface hover:text-ink"
            aria-label={unreadNotifications > 0 ? `${unreadNotifications} notificações não lidas` : "Notificações"}
          >
            <Bell size={16} aria-hidden />
            {unreadNotifications > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-bold text-white">
                {unreadNotifications > 9 ? "9+" : unreadNotifications}
              </span>
            ) : null}
          </Link>

          <Link
            href="/ia"
            className="hidden items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-navy sm:flex"
          >
            <Sparkles size={13} className="text-accent" aria-hidden />
            Assistente
          </Link>
        </header>

        {subscription && !subscription.active ? (
          <div className="border-b border-[#f5e3c6] bg-warning-soft px-4 py-2.5 sm:px-6">
            <p className="text-[12px] text-[#7a4807]">
              <span className="font-semibold">Assinatura {subscription.statusLabel.toLowerCase()}.</span>{" "}
              <Link href="/assinatura" className="underline">
                Ver instruções de pagamento
              </Link>
            </p>
          </div>
        ) : null}

        <main id="conteudo" className="mx-auto w-full max-w-[86rem] px-4 py-5 pb-20 sm:px-6 sm:py-6 sm:pb-20 lg:pb-6">
          {children}
        </main>

        <footer className="mx-auto flex w-full max-w-[86rem] flex-col gap-1 px-4 pb-6 text-[10.5px] text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>
            ManageOne · {company.name}
          </span>
          <span className="flex items-center gap-2">
            <Link href="/termos" className="hover:text-ink">
              Termos
            </Link>
            <span aria-hidden>·</span>
            <Link href="/privacidade" className="hover:text-ink">
              Privacidade
            </Link>
            <span aria-hidden>·</span>
            <Link href="/suporte" className="hover:text-ink">
              Suporte
            </Link>
          </span>
        </footer>
      </div>

      {mobileOpen ? null : <FloatingAssistant />}
    </div>
  );
}

function FloatingAssistant() {
  const pathname = usePathname();
  if (pathname.startsWith("/ia")) return null;
  return (
    <Link
      href="/ia"
      className="fixed bottom-4 right-4 z-20 flex h-11 items-center gap-2 rounded-full bg-ink px-4 text-[12.5px] font-medium text-white shadow-lift transition-colors hover:bg-navy lg:hidden"
      aria-label="Abrir assistente ManageOne IA"
    >
      <Sparkles size={15} className="text-accent" aria-hidden />
      IA
    </Link>
  );
}
