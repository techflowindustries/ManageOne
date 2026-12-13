import type { Metadata, Viewport } from "next";
import "./globals.css";
import { APP_NAME, APP_TAGLINE, APP_URL } from "@/lib/config";

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    default: `${APP_NAME} — ${APP_TAGLINE}`,
    template: `%s · ${APP_NAME}`,
  },
  description:
    "Organize clientes, agendamentos, orçamentos, estoque e ordens de serviço em uma única plataforma. Sua empresa sob controle, com inteligência artificial integrada.",
  applicationName: APP_NAME,
  robots: { index: true, follow: true },
  openGraph: {
    title: `${APP_NAME} — ${APP_TAGLINE}`,
    description:
      "Clientes, agendamentos, orçamentos, estoque e ordens de serviço em uma única plataforma.",
    type: "website",
    locale: "pt_BR",
    siteName: APP_NAME,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#10294D",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-100 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:text-white"
        >
          Ir para o conteúdo
        </a>
        {children}
      </body>
    </html>
  );
}
