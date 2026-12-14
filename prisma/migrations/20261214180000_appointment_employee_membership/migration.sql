-- Enforce that an assigned appointment employee is a member of the same company.
-- Preflight was run against the isolated Preview database before preparing this migration.
CREATE UNIQUE INDEX "Membership_companyId_userId_key"
  ON "Membership"("companyId", "userId");

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_companyId_employeeId_membership_fkey"
  FOREIGN KEY ("companyId", "employeeId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
