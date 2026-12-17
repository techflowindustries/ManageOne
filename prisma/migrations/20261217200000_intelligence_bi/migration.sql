-- CreateEnum
CREATE TYPE "BiAutomationMetric" AS ENUM ('RECEITA_MES', 'ORCAMENTOS_PARADOS', 'ESTOQUE_BAIXO', 'ORDENS_ATRASADAS', 'CLIENTES_INATIVOS', 'CONTAS_VENCIDAS');

-- CreateEnum
CREATE TYPE "BiAutomationOperator" AS ENUM ('MAIOR_QUE', 'MENOR_QUE', 'MAIOR_OU_IGUAL', 'MENOR_OU_IGUAL');

-- CreateEnum
CREATE TYPE "BiAutomationAction" AS ENUM ('CRIAR_LEMBRETE', 'ENVIAR_NOTIFICACAO');

-- CreateTable
CREATE TABLE "BiReport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "preset" TEXT NOT NULL,
    "periodFrom" TIMESTAMP(3) NOT NULL,
    "periodTo" TIMESTAMP(3) NOT NULL,
    "narrative" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BiReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiAutomationRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "metric" "BiAutomationMetric" NOT NULL,
    "operator" "BiAutomationOperator" NOT NULL,
    "threshold" INTEGER NOT NULL,
    "action" "BiAutomationAction" NOT NULL,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIA',
    "message" TEXT NOT NULL,
    "cooldownHours" INTEGER NOT NULL DEFAULT 24,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastTriggeredAt" TIMESTAMP(3),
    "lastValue" INTEGER,
    "lastResult" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BiAutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiAutomationRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "action" "BiAutomationAction" NOT NULL,
    "result" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BiAutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BiReport_companyId_createdAt_idx" ON "BiReport"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BiReport_companyId_id_key" ON "BiReport"("companyId", "id");

-- CreateIndex
CREATE INDEX "BiAutomationRule_companyId_active_idx" ON "BiAutomationRule"("companyId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "BiAutomationRule_companyId_id_key" ON "BiAutomationRule"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "BiAutomationRun_companyId_id_key" ON "BiAutomationRun"("companyId", "id");

-- CreateIndex
CREATE INDEX "BiAutomationRun_companyId_ruleId_createdAt_idx" ON "BiAutomationRun"("companyId", "ruleId", "createdAt");

-- CreateIndex
CREATE INDEX "BiAutomationRun_companyId_createdAt_idx" ON "BiAutomationRun"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "BiReport" ADD CONSTRAINT "BiReport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiReport" ADD CONSTRAINT "BiReport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiReport" ADD CONSTRAINT "BiReport_companyId_createdById_membership_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "Membership"("companyId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiAutomationRule" ADD CONSTRAINT "BiAutomationRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiAutomationRule" ADD CONSTRAINT "BiAutomationRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiAutomationRule" ADD CONSTRAINT "BiAutomationRule_companyId_createdById_membership_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "Membership"("companyId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiAutomationRun" ADD CONSTRAINT "BiAutomationRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiAutomationRun" ADD CONSTRAINT "BiAutomationRun_companyId_ruleId_tenant_fkey" FOREIGN KEY ("companyId", "ruleId") REFERENCES "BiAutomationRule"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

