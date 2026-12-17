import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";

/**
 * Só o site público e as páginas legais são indexáveis.
 * Área autenticada, admin, onboarding e assinatura ficam fora do índice.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/termos", "/privacidade", "/cancelamento", "/dados"],
        disallow: [
          "/painel",
          "/agenda",
          "/clientes",
          "/orcamentos",
          "/estoque",
          "/ordens",
          "/relatorios",
          "/inteligencia",
          "/ia",
          "/lembretes",
          "/notificacoes",
          "/equipe",
          "/rh",
          "/financeiro",
          "/crm",
          "/compras",
          "/documentos",
          "/whatsapp",
          "/configuracoes",
          "/assinatura",
          "/suporte",
          "/onboarding",
          "/admin",
          "/api",
          "/login",
          "/cadastro",
          "/recuperar-senha",
          "/redefinir-senha",
        ],
      },
    ],
    sitemap: `${APP_URL}/sitemap.xml`,
    host: APP_URL,
  };
}
