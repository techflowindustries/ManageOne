import { describe, expect, it } from "vitest";
import { MAX_PAGE, buildPaginationHref, parsePage, sanitizeSearch } from "@/lib/pagination";

describe("buildPaginationHref", () => {
  it("não escreve a página 1 na URL e devolve o caminho limpo", () => {
    expect(buildPaginationHref("/crm", {}, 1)).toBe("/crm");
    expect(buildPaginationHref("/crm", { q: undefined }, 1)).toBe("/crm");
  });

  it("escreve páginas maiores que 1 e preserva filtros existentes", () => {
    expect(buildPaginationHref("/admin", { q: "oficina", status: "ATIVA" }, 2)).toBe(
      "/admin?q=oficina&status=ATIVA&page=2",
    );
    expect(buildPaginationHref("/admin", {}, 3)).toBe("/admin?page=3");
  });

  it("substitui o parâmetro de página anterior em vez de duplicar", () => {
    expect(buildPaginationHref("/crm", { page: "4", linksPage: "2" }, 5)).toBe(
      "/crm?linksPage=2&page=5",
    );
    expect(buildPaginationHref("/crm", { page: "4" }, 1)).toBe("/crm");
  });

  it("respeita pageParam alternativo sem perder o outro parâmetro da rota", () => {
    expect(buildPaginationHref("/compras", { page: "2", spage: "3" }, 4, "spage")).toBe(
      "/compras?page=2&spage=4",
    );
    expect(buildPaginationHref("/crm", { page: "2" }, 2, "linksPage")).toBe(
      "/crm?page=2&linksPage=2",
    );
  });

  it("ignora filtros vazios e codifica caracteres especiais", () => {
    expect(buildPaginationHref("/admin", { q: "", status: undefined }, 2)).toBe("/admin?page=2");
    expect(buildPaginationHref("/admin", { q: "a&b c" }, 2)).toBe("/admin?q=a%26b+c&page=2");
  });
});

describe("parsePage e sanitizeSearch (contrato reutilizado na Etapa 9)", () => {
  it("normaliza páginas inválidas e respeita o teto", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-1")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("2")).toBe(2);
    expect(parsePage("2.9")).toBe(2);
    expect(parsePage("999999999")).toBe(MAX_PAGE);
    expect(parsePage("50", 10)).toBe(10);
  });

  it("trunca e limpa o termo de busca", () => {
    expect(sanitizeSearch("  abc  ")).toBe("abc");
    expect(sanitizeSearch("x".repeat(500))).toHaveLength(100);
    expect(sanitizeSearch(undefined)).toBe("");
  });
});
