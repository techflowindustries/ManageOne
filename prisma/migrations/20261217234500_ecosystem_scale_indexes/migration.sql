-- CreateIndex
CREATE INDEX "ApiKey_companyId_active_idx" ON "ApiKey"("companyId", "active");

-- CreateIndex
CREATE INDEX "CrmOpportunity_companyId_updatedAt_idx" ON "CrmOpportunity"("companyId", "updatedAt");

-- CreateIndex
CREATE INDEX "CustomerTagLink_companyId_createdAt_idx" ON "CustomerTagLink"("companyId", "createdAt");

