CREATE TABLE "GmailMailbox" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "encryptedRefreshToken" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GmailMailbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GmailMailbox_email_key" ON "GmailMailbox"("email");
