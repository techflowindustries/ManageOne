ALTER TABLE "AiConversation"
  ADD CONSTRAINT "AiConversation_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "SupportTicket"
  ADD CONSTRAINT "SupportTicket_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE CASCADE
  ON UPDATE CASCADE;
