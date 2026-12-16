ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_companyId_assigneeId_membership_fkey"
  FOREIGN KEY ("companyId", "assigneeId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
