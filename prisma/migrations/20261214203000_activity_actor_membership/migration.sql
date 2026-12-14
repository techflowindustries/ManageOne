ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "Quote"
  ADD CONSTRAINT "Quote_companyId_createdById_membership_fkey"
  FOREIGN KEY ("companyId", "createdById")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_companyId_createdById_membership_fkey"
  FOREIGN KEY ("companyId", "createdById")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_companyId_actorUserId_membership_fkey"
  FOREIGN KEY ("companyId", "actorUserId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;