-- Enforce company ownership across core tenant relations.
-- Preflight first: abort without changing schema if legacy data crosses tenants.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Appointment" a JOIN "Customer" c ON c."id" = a."customerId"
    WHERE a."companyId" <> c."companyId"
  ) THEN RAISE EXCEPTION 'Tenant integrity check failed: Appointment.customerId crosses companies'; END IF;

  IF EXISTS (
    SELECT 1 FROM "Appointment" a JOIN "Service" s ON s."id" = a."serviceId"
    WHERE a."serviceId" IS NOT NULL AND a."companyId" <> s."companyId"
  ) THEN RAISE EXCEPTION 'Tenant integrity check failed: Appointment.serviceId crosses companies'; END IF;

  IF EXISTS (
    SELECT 1 FROM "Quote" q JOIN "Customer" c ON c."id" = q."customerId"
    WHERE q."companyId" <> c."companyId"
  ) THEN RAISE EXCEPTION 'Tenant integrity check failed: Quote.customerId crosses companies'; END IF;

  IF EXISTS (
    SELECT 1 FROM "Product" p JOIN "Category" c ON c."id" = p."categoryId"
    WHERE p."categoryId" IS NOT NULL AND p."companyId" <> c."companyId"
  ) THEN RAISE EXCEPTION 'Tenant integrity check failed: Product.categoryId crosses companies'; END IF;

  IF EXISTS (
    SELECT 1 FROM "StockMovement" sm JOIN "Product" p ON p."id" = sm."productId"
    WHERE sm."companyId" <> p."companyId"
  ) THEN RAISE EXCEPTION 'Tenant integrity check failed: StockMovement.productId crosses companies'; END IF;

  IF EXISTS (
    SELECT 1 FROM "WorkOrder" wo JOIN "Customer" c ON c."id" = wo."customerId"
    WHERE wo."companyId" <> c."companyId"
  ) THEN RAISE EXCEPTION 'Tenant integrity check failed: WorkOrder.customerId crosses companies'; END IF;
END $$;

-- Composite unique keys are required targets for the tenant-aware foreign keys.
CREATE UNIQUE INDEX "Customer_companyId_id_key" ON "Customer"("companyId", "id");
CREATE UNIQUE INDEX "Service_companyId_id_key" ON "Service"("companyId", "id");
CREATE UNIQUE INDEX "Category_companyId_id_key" ON "Category"("companyId", "id");
CREATE UNIQUE INDEX "Product_companyId_id_key" ON "Product"("companyId", "id");

-- Keep the existing single-column relations for Prisma's established delete behavior;
-- these additional constraints guarantee that the related record belongs to the same company.
ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_companyId_customerId_tenant_fkey"
  FOREIGN KEY ("companyId", "customerId")
  REFERENCES "Customer"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_companyId_serviceId_tenant_fkey"
  FOREIGN KEY ("companyId", "serviceId")
  REFERENCES "Service"("companyId", "id")
  ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "Quote"
  ADD CONSTRAINT "Quote_companyId_customerId_tenant_fkey"
  FOREIGN KEY ("companyId", "customerId")
  REFERENCES "Customer"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_companyId_categoryId_tenant_fkey"
  FOREIGN KEY ("companyId", "categoryId")
  REFERENCES "Category"("companyId", "id")
  ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_companyId_productId_tenant_fkey"
  FOREIGN KEY ("companyId", "productId")
  REFERENCES "Product"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_companyId_customerId_tenant_fkey"
  FOREIGN KEY ("companyId", "customerId")
  REFERENCES "Customer"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
