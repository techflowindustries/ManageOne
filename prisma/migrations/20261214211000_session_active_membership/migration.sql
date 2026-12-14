ALTER TABLE "Session"
  ADD CONSTRAINT "Session_activeCompanyId_userId_membership_fkey"
  FOREIGN KEY ("activeCompanyId", "userId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE CASCADE
  ON UPDATE CASCADE;
