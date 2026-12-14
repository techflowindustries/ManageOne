ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_companyId_createdById_membership_fkey"
  FOREIGN KEY ("companyId", "createdById")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
