ALTER TABLE "DataRequest"
  ADD COLUMN "identityVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "identityVerifiedById" TEXT,
  ADD COLUMN "handledById" TEXT;