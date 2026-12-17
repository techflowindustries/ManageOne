-- CreateEnum
CREATE TYPE "WhatsAppConversationStatus" AS ENUM ('ABERTA', 'EM_ATENDIMENTO', 'ENCERRADA');

-- CreateEnum
CREATE TYPE "WhatsAppMessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "WhatsAppMessageSender" AS ENUM ('CONTATO', 'EQUIPE', 'IA', 'AUTOMACAO');

-- CreateEnum
CREATE TYPE "WhatsAppMessageStatus" AS ENUM ('RECEBIDA', 'ENVIADA', 'ENTREGUE', 'LIDA', 'FALHA');

-- CreateEnum
CREATE TYPE "WhatsAppAutomationTrigger" AS ENUM ('PRIMEIRA_MENSAGEM', 'PALAVRA_CHAVE');

-- AlterEnum
ALTER TYPE "ModuleKey" ADD VALUE 'WHATSAPP';

-- CreateTable
CREATE TABLE "WhatsAppAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "businessAccountId" TEXT,
    "displayPhoneNumber" TEXT,
    "encryptedAccessToken" TEXT NOT NULL,
    "verifyTokenHash" TEXT NOT NULL,
    "aiAutoReply" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppContact" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "customerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppConversation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "status" "WhatsAppConversationStatus" NOT NULL DEFAULT 'ABERTA',
    "assignedToId" TEXT,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessagePreview" TEXT,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppMessage" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "waMessageId" TEXT,
    "direction" "WhatsAppMessageDirection" NOT NULL,
    "sender" "WhatsAppMessageSender" NOT NULL,
    "status" "WhatsAppMessageStatus" NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL,
    "authorUserId" TEXT,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppAutomation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "WhatsAppAutomationTrigger" NOT NULL,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "replyText" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_companyId_key" ON "WhatsAppAccount"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_phoneNumberId_key" ON "WhatsAppAccount"("phoneNumberId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_verifyTokenHash_key" ON "WhatsAppAccount"("verifyTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_companyId_id_key" ON "WhatsAppAccount"("companyId", "id");

-- CreateIndex
CREATE INDEX "WhatsAppContact_companyId_customerId_idx" ON "WhatsAppContact"("companyId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppContact_companyId_id_key" ON "WhatsAppContact"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppContact_companyId_phone_key" ON "WhatsAppContact"("companyId", "phone");

-- CreateIndex
CREATE INDEX "WhatsAppConversation_companyId_status_lastMessageAt_idx" ON "WhatsAppConversation"("companyId", "status", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConversation_companyId_id_key" ON "WhatsAppConversation"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConversation_companyId_contactId_key" ON "WhatsAppConversation"("companyId", "contactId");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_companyId_conversationId_createdAt_idx" ON "WhatsAppMessage"("companyId", "conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppMessage_companyId_id_key" ON "WhatsAppMessage"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppMessage_companyId_waMessageId_key" ON "WhatsAppMessage"("companyId", "waMessageId");

-- CreateIndex
CREATE INDEX "WhatsAppAutomation_companyId_active_idx" ON "WhatsAppAutomation"("companyId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAutomation_companyId_id_key" ON "WhatsAppAutomation"("companyId", "id");

-- AddForeignKey
ALTER TABLE "WhatsAppAccount" ADD CONSTRAINT "WhatsAppAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppContact" ADD CONSTRAINT "WhatsAppContact_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppContact" ADD CONSTRAINT "WhatsAppContact_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppContact" ADD CONSTRAINT "WhatsAppContact_companyId_customerId_tenant_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConversation" ADD CONSTRAINT "WhatsAppConversation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConversation" ADD CONSTRAINT "WhatsAppConversation_companyId_contactId_tenant_fkey" FOREIGN KEY ("companyId", "contactId") REFERENCES "WhatsAppContact"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConversation" ADD CONSTRAINT "WhatsAppConversation_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConversation" ADD CONSTRAINT "WhatsAppConversation_companyId_assignedToId_membership_fkey" FOREIGN KEY ("companyId", "assignedToId") REFERENCES "Membership"("companyId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_companyId_conversationId_tenant_fkey" FOREIGN KEY ("companyId", "conversationId") REFERENCES "WhatsAppConversation"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_companyId_authorUserId_membership_fkey" FOREIGN KEY ("companyId", "authorUserId") REFERENCES "Membership"("companyId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppAutomation" ADD CONSTRAINT "WhatsAppAutomation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

