import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const pages: { path: string; priority: number; changeFrequency: "weekly" | "monthly" | "yearly" }[] = [
    { path: "", priority: 1, changeFrequency: "weekly" },
    { path: "/termos", priority: 0.4, changeFrequency: "yearly" },
    { path: "/privacidade", priority: 0.4, changeFrequency: "yearly" },
    { path: "/cancelamento", priority: 0.4, changeFrequency: "yearly" },
    { path: "/dados", priority: 0.4, changeFrequency: "yearly" },
  ];

  return pages.map((page) => ({
    url: `${APP_URL}${page.path}`,
    lastModified: now,
    changeFrequency: page.changeFrequency,
    priority: page.priority,
  }));
}
