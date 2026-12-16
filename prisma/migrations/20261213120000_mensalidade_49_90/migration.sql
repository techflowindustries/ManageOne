-- Mensalidade de R$ 79,90 para R$ 49,90.
-- O código Pix estático em src/lib/config.ts já cobra o novo valor (campo 54 = 49.90).

-- 1) Nova assinatura passa a nascer com o valor atualizado.
ALTER TABLE "Subscription" ALTER COLUMN "amountCents" SET DEFAULT 4990;

-- 2) Assinaturas ainda no valor antigo acompanham a mudança de preço.
--    Pagamentos já registrados permanecem intactos como histórico.
UPDATE "Subscription"
SET "amountCents" = 4990
WHERE "amountCents" = 7990;
