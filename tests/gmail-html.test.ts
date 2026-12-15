import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { decodeHtmlEntities } from "@/lib/services/gmail-inbox";

/**
 * Decodificação das entidades HTML do corpo de e-mails (usada quando a
 * mensagem não tem parte text/plain). Precisa resolver cada entidade uma
 * única vez: `&amp;lt;` é o texto literal "&lt;", nunca "<".
 */
describe("decodeHtmlEntities", () => {
  it("decodifica entidades nomeadas e numéricas usuais", () => {
    expect(decodeHtmlEntities("Olá&nbsp;mundo &amp; cia &lt;b&gt; &quot;ok&quot; &#39;sim&#39; &apos;vai&apos;")).toBe(
      "Olá mundo & cia <b> \"ok\" 'sim' 'vai'",
    );
    expect(decodeHtmlEntities("&#65;&#x42;&#X43;")).toBe("ABC");
    expect(decodeHtmlEntities("&#193;gua")).toBe("Água");
  });

  it("não decodifica duas vezes texto com escape duplo", () => {
    // O código antigo (replace em cadeia) transformava &amp;lt; em "<".
    expect(decodeHtmlEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
    expect(decodeHtmlEntities("&amp;amp;")).toBe("&amp;");
    expect(decodeHtmlEntities("&amp;#60;")).toBe("&#60;");
    expect(decodeHtmlEntities("use &amp;nbsp; literal")).toBe("use &nbsp; literal");
  });

  it("mantém literal entidade desconhecida ou fora do intervalo Unicode", () => {
    expect(decodeHtmlEntities("&desconhecida; &; & sem ponto e vírgula")).toBe("&desconhecida; &; & sem ponto e vírgula");
    expect(decodeHtmlEntities("&#x110000; &#999999999999;")).toBe("&#x110000; &#999999999999;");
    expect(decodeHtmlEntities("")).toBe("");
  });
});
