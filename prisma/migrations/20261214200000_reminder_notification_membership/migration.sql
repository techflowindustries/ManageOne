ALTER TABLE "Reminder"
  ADD CONSTRAINT "Reminder_companyId_assignedToId_membership_fkey"
  FOREIGN KEY ("companyId", "assignedToId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "Reminder"
  ADD CONSTRAINT "Reminder_companyId_createdById_membership_fkey"
  FOREIGN KEY ("companyId", "createdById")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "Notification"
  ADD CONSTRAINT "Notification_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
