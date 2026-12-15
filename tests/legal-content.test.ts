import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), "utf8").replace(/\r\n/g, "\n");
}

const config = read("src/lib/config.ts");
const layout = read("src/components/legal/legal-layout.tsx");
const termos = read("src/app/(legal)/termos/page.tsx");
const privacidade = read("src/app/(legal)/privacidade/page.tsx");
const cancelamento = read("src/app/(legal)/cancelamento/page.tsx");
const dados = read("src/app/(legal)/dados/page.tsx");

describe("páginas jurídicas — dados fornecidos e pendências explícitas", () => {
  it("usa os dados públicos fornecidos como padrão, com override por ambiente", () => {
    expect(config).toContain('"Maria Madalena Barbosa Cabral de Lima"');
    expect(config).toContain('"manageone.servicess@gmail.com"');
    expect(config).toMatch(/LEGAL_DPO_NAME\s*=[\s\S]*?process\.env\.LEGAL_DPO_NAME/);
    expect(config).toMatch(/LEGAL_CONTACT_EMAIL\s*=[\s\S]*?process\.env\.LEGAL_CONTACT_EMAIL/);
    expect(config).toMatch(/dpoEmail:\s*process\.env\.LEGAL_DPO_EMAIL\?\.trim\(\)\s*\|\|\s*LEGAL_CONTACT_EMAIL/);
  });

  it("identifica a responsável, o DPO e o e-mail de contato nas páginas", () => {
    for (const page of [termos, privacidade, cancelamento, dados]) {
      expect(page).toContain('updatedAt="15 de dezembro de 2026"');
    }
    expect(termos).toContain("LEGAL_DPO_NAME");
    expect(termos).toContain("LEGAL_CONTACT_EMAIL");
    expect(privacidade).toContain("LEGAL_DPO_NAME");
    expect(privacidade).toContain("LEGAL.dpoEmail");
    expect(cancelamento).toContain("LEGAL_CONTACT_EMAIL");
    expect(dados).toContain("LEGAL.dpoName");
    expect(dados).toContain("LEGAL.dpoEmail");
    expect(privacidade).not.toContain("SUPPORT_EMAIL");
    expect(privacidade).not.toContain("instalação de testes");
    expect(privacidade).toContain("aws-sa-east-1");
  });

  it("mantém o aviso de rascunho para os dados ainda não fornecidos (razão social, CNPJ/CPF e endereço)", () => {
    const pendingBlock = layout.slice(layout.indexOf("const pending = ["), layout.indexOf("].filter(([, value]) => !value);"));
    expect(pendingBlock).toContain("LEGAL.companyName");
    expect(pendingBlock).toContain("LEGAL.cnpj");
    expect(pendingBlock).toContain("LEGAL.address");
    expect(pendingBlock).not.toContain("dpoEmail");
    expect(termos).toContain("[PREENCHER: CNPJ ou CPF]");
    expect(termos).toContain("[PREENCHER: endereço]");

    for (const page of [termos, privacidade, cancelamento, dados, layout]) {
      // Nenhum CNPJ/razão social/endereço inventado.
      expect(page).not.toMatch(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
    }
  });

  it("política de cancelamento reflete Pix e cartão recorrente via Mercado Pago, sem 'via Pix' como única forma", () => {
    expect(cancelamento).not.toMatch(/novo período via Pix\./i);
    expect(cancelamento).toMatch(/Pix ou cadastrando novamente um cartão/i);
    expect(cancelamento).toContain("Mercado Pago");
    expect(cancelamento).toMatch(/não há cobrança nem confirmação\s+manual/i);
  });

  it("termos mantêm o preço e as formas de pagamento reais", () => {
    expect(termos).toContain("PLAN_PRICE_LABEL");
    expect(termos).toMatch(/Pix ou cartão de crédito recorrente, processados pelo Mercado Pago/);
    expect(termos).toContain("Manage One");
  });
});
