-- Preserve referential integrity for LGPD request reviewers and handlers.
-- Existing references were preflight-checked on the isolated Preview database.

ALTER TABLE "DataRequest"
  ADD CONSTRAINT "DataRequest_identityVerifiedById_fkey"
  FOREIGN KEY ("identityVerifiedById")
  REFERENCES "User"("id")
  ON DELETE SET NULL
  ON UPDATE CASCADE;

ALTER TABLE "DataRequest"
  ADD CONSTRAINT "DataRequest_handledById_fkey"
  FOREIGN KEY ("handledById")
  REFERENCES "User"("id")
  ON DELETE SET NULL
  ON UPDATE CASCADE;

CREATE INDEX "DataRequest_identityVerifiedById_idx"
  ON "DataRequest"("identityVerifiedById");

CREATE INDEX "DataRequest_handledById_idx"
  ON "DataRequest"("handledById");
