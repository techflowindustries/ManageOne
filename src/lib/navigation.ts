import type { ModuleKey } from "@prisma/client";

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  module?: ModuleKey;
  badge?: "appointments" | "quotes" | "stock" | "orders" | "reminders" | "ia";
  exact?: boolean;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export const navigation: NavGroup[] = [
  {
    title: "Visão geral",
    items: [
      { href: "/painel", label: "Dashboard", icon: "LayoutDashboard", exact: true },
      { href: "/ia", label: "ManageOne IA", icon: "Sparkles", module: "IA" },
      { href: "/operacoes-autonomas", label: "Operações Autônomas", icon: "Zap", module: "IA" },
      { href: "/relatorios", label: "Relatórios", icon: "BarChart3", module: "RELATORIOS" },
    ],
  },
  {
    title: "Operação",
    items: [
      { href: "/agenda", label: "Agenda", icon: "CalendarDays", module: "AGENDA", badge: "appointments" },
      { href: "/orcamentos", label: "Orçamento", icon: "FileText", module: "ORCAMENTOS", badge: "quotes" },
      { href: "/clientes", label: "Clientes", icon: "Users", module: "CLIENTES" },
      { href: "/estoque", label: "Estoque", icon: "Boxes", module: "ESTOQUE", badge: "stock" },
      { href: "/ordens", label: "Ordens de Serviço", icon: "ClipboardList", module: "ORDENS", badge: "orders" },
    ],
  },
  {
    title: "Rotina",
    items: [
      { href: "/lembretes", label: "Lembretes", icon: "BellRing", badge: "reminders" },
      { href: "/notificacoes", label: "Notificações", icon: "Inbox" },
      { href: "/equipe", label: "Equipe", icon: "UserCog" },
    ],
  },
  {
    title: "Conta",
    items: [
      { href: "/configuracoes", label: "Configurações", icon: "Settings" },
      { href: "/assinatura", label: "Assinatura", icon: "CreditCard" },
      { href: "/suporte", label: "Suporte", icon: "LifeBuoy" },
    ],
  },
];

export const pageTitles: Record<string, string> = {
  "/painel": "Dashboard",
  "/agenda": "Agenda",
  "/orcamentos": "Orçamento",
  "/clientes": "Clientes",
  "/estoque": "Estoque",
  "/ordens": "Ordens de Serviço",
  "/ia": "ManageOne IA",
  "/operacoes-autonomas": "Operações Autônomas",
  "/lembretes": "Lembretes",
  "/notificacoes": "Notificações",
  "/equipe": "Equipe",
  "/configuracoes": "Configurações",
  "/assinatura": "Assinatura",
  "/suporte": "Suporte",
  "/relatorios": "Relatórios",
};
