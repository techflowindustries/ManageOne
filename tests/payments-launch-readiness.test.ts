import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), "utf8").replace(/\r\n/g, "\n");
}

const billingActions = read("src/app/(app)/assinatura/billing-actions.ts");
const subscriptionPage = read("src/app/(app)/assinatura/page.tsx");
const adminActions = read("src/app/(admin)/admin/actions.ts");
const adminCompanyPage = read("src/app/(admin)/admin/empresas/[id]/page.tsx");
const schema = read("prisma/schema.prisma");

function migrationFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return migrationFiles(full);
    return entry.name.endsWith(".sql") ? [full] : [];
  });
}

describe("lançamento financeiro: somente Mercado Pago", () => {
  it("as ações de cobrança não oferecem pagamento manual nem confirmação manual", () => {
    const exported = [...billingActions.matchAll(/export async function (\w+)/g)].map((match) => match[1]);

    expect(exported.sort()).toEqual(
      [
        "approvePreviewSubscriptionRenewalAction",
        "cancelNonRecurringAction",
        "cancelRecurringAction",
        "createPixOrderAction",
        "failPreviewSubscriptionRenewalAction",
        "refreshPixOrderAction",
        "startPreviewSubscriptionSimulationAction",
        "subscribeWithCardAction",
        "syncRecurringStatusAction",
      ].sort(),
    );
    expect(exported.some((name) => /manual|confirm/i.test(name))).toBe(false);
    expect(billingActions).not.toMatch(/method:\s*"MANUAL"/);
    expect(billingActions).not.toMatch(/method:\s*"OUTRO"/);
    expect(billingActions).toContain('provider: PIX_PROVIDER');
    expect(billingActions).toContain('method: "PIX"');
    expect(billingActions).toContain('method: "CARTAO"');
  });

  it("o admin não cria nem confirma pagamentos: apenas consulta o histórico", () => {
    for (const source of [adminActions, adminCompanyPage]) {
      expect(source).not.toMatch(/db\.payment\.(create|update|updateMany|delete|deleteMany|upsert)\s*\(/);
    }
    expect(adminActions).not.toMatch(/payment\.(create|update|delete|upsert)\s*\(/);
    expect(adminActions).not.toMatch(/markPayment|confirmManual|approveManual|liberarManual/i);
  });

  it("a tela de assinatura oferece somente Pix via Mercado Pago e cartão recorrente", () => {
    expect(subscriptionPage).toContain("PixOrderPanel");
    expect(subscriptionPage).toContain("CardSubscriptionForm");
    expect(subscriptionPage).toMatch(/\{\s*id:\s*"pix",\s*label:\s*"Pix"/);
    expect(subscriptionPage).toMatch(/\{\s*id:\s*"cartao",\s*label:\s*"Cartão de crédito"/);
    expect(subscriptionPage).not.toMatch(/id:\s*"manual"/i);
    expect(subscriptionPage).not.toMatch(/chave\s+pix/i);
    expect(subscriptionPage).not.toMatch(/confirmar\s+pagamento\s+manual/i);
  });

  it("a tela de assinatura usa a mesma regra única de acesso dos módulos", () => {
    expect(subscriptionPage).toContain("hasModuleAccess(subscription, now, SUBSCRIPTION_GRACE_DAYS)");
    expect(subscriptionPage).not.toMatch(/\bhasActiveAccess\b/);
  });

  it("mantém a exibição do histórico de pagamentos legados (inclusive MANUAL)", () => {
    expect(schema).toMatch(/enum PaymentMethod \{[^}]*\bMANUAL\b/s);
    expect(schema).toMatch(/model Payment \{[\s\S]*?provider\s+String\?/);
    expect(schema).toMatch(/model Payment \{[\s\S]*?providerOrderId\s+String\?/);

    // O histórico da empresa é listado sem filtro por provedor/forma: registros antigos continuam visíveis.
    expect(subscriptionPage).toMatch(/db\.payment\.findMany\(\{\s*where:\s*\{ companyId \},\s*orderBy:\s*\{ createdAt: "desc" \},\s*take:\s*24,?\s*\}\)/);
    expect(subscriptionPage).toContain('MANUAL: "Manual"');
    expect(subscriptionPage).toContain("payments.map((payment) => (");
    expect(subscriptionPage).toContain('payment.method === "CARTAO" ? "Cartão" : "Manual"');

    // Nenhuma migração apaga pagamentos ou assinaturas existentes.
    const migrations = migrationFiles(path.join(root, "prisma", "migrations"));
    expect(migrations.length).toBeGreaterThan(0);
    for (const file of migrations) {
      const sql = readFileSync(file, "utf8");
      expect(sql, file).not.toMatch(/DELETE\s+FROM\s+"?Payment"?\b/i);
      expect(sql, file).not.toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"?Payment"?\b/i);
      expect(sql, file).not.toMatch(/DELETE\s+FROM\s+"?Subscription"?\b/i);
      expect(sql, file).not.toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"?Subscription"?\b/i);
    }
  });
});
