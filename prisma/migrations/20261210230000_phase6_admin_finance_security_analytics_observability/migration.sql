-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_ADMIN', 'PLATFORM_REVIEWER', 'SUPPORT_AGENT', 'FINANCE_OPERATOR', 'SECURITY_OPERATOR');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'DISCREPANCIES_FOUND', 'RESOLVED');

-- CreateEnum
CREATE TYPE "DiscrepancyType" AS ENUM ('MISSING_IN_PLATFORM', 'MISSING_IN_GATEWAY', 'AMOUNT_MISMATCH', 'STATUS_MISMATCH', 'CURRENCY_MISMATCH');

-- CreateEnum
CREATE TYPE "DiscrepancyResolutionStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED_COMPENSATED', 'RESOLVED_NO_ACTION', 'DISMISSED');

-- CreateEnum
CREATE TYPE "ModerationTargetType" AS ENUM ('RATING', 'CONVERSATION', 'MESSAGE', 'VERIFICATION_CASE');

-- CreateEnum
CREATE TYPE "ModerationCaseStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'ACTION_TAKEN', 'DISMISSED');

-- CreateEnum
CREATE TYPE "SecurityAlertSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "SecurityAlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "DevicePlatform" AS ENUM ('ANDROID', 'IOS', 'WEB');




-- AlterTable
ALTER TABLE "sos_incidents" ADD COLUMN     "assignedToUserId" UUID,
ADD COLUMN     "escalationCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "admin_role_assignments" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "grantedByUserId" UUID,
    "reason" TEXT,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_action_logs" (
    "id" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "beforeState" JSONB,
    "afterState" JSONB,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_action_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_reconciliations" (
    "id" UUID NOT NULL,
    "providerName" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "ReconciliationStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "totalPlatformCount" INTEGER NOT NULL DEFAULT 0,
    "totalGatewayCount" INTEGER NOT NULL DEFAULT 0,
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "discrepancyCount" INTEGER NOT NULL DEFAULT 0,
    "platformTotalMinor" BIGINT NOT NULL DEFAULT 0,
    "gatewayTotalMinor" BIGINT NOT NULL DEFAULT 0,
    "initiatedByUserId" UUID NOT NULL,
    "resolvedByUserId" UUID,
    "summaryNotes" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "financial_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_discrepancies" (
    "id" UUID NOT NULL,
    "reconciliationId" UUID NOT NULL,
    "paymentTransactionId" UUID,
    "providerOrderId" TEXT,
    "providerPaymentId" TEXT,
    "discrepancyType" "DiscrepancyType" NOT NULL,
    "platformAmountMinor" BIGINT,
    "gatewayAmountMinor" BIGINT,
    "platformStatus" TEXT,
    "gatewayStatus" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "resolutionStatus" "DiscrepancyResolutionStatus" NOT NULL DEFAULT 'OPEN',
    "resolutionNotes" TEXT,
    "compensatingJournalEntryId" UUID,
    "resolvedByUserId" UUID,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reconciliation_discrepancies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_assignments" (
    "id" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "assignedToUserId" UUID NOT NULL,
    "assignedByUserId" UUID,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassignedAt" TIMESTAMP(3),

    CONSTRAINT "support_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_cases" (
    "id" UUID NOT NULL,
    "targetType" "ModerationTargetType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "reportedByUserId" UUID,
    "assignedToUserId" UUID,
    "status" "ModerationCaseStatus" NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "decision" TEXT,
    "resolutionNotes" TEXT,
    "resolvedByUserId" UUID,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "moderation_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_alerts" (
    "id" UUID NOT NULL,
    "alertType" TEXT NOT NULL,
    "severity" "SecurityAlertSeverity" NOT NULL,
    "status" "SecurityAlertStatus" NOT NULL DEFAULT 'OPEN',
    "userId" UUID,
    "agencyId" UUID,
    "ipAddress" TEXT,
    "summary" TEXT NOT NULL,
    "details" JSONB,
    "acknowledgedByUserId" UUID,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedByUserId" UUID,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNotes" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "security_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_device_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "providerName" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "deviceToken" TEXT NOT NULL,
    "deviceLabel" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_device_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "rolloutPercentage" INTEGER NOT NULL DEFAULT 100,
    "metadata" JSONB,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operational_metric_snapshots" (
    "id" UUID NOT NULL,
    "serviceRole" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "avgLatencyMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "p95LatencyMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "activeSockets" INTEGER NOT NULL DEFAULT 0,
    "queueDepthSummary" JSONB NOT NULL,
    "workerHeartbeats" JSONB NOT NULL,
    "providerHealth" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operational_metric_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_role_assignments_userId_isActive_idx" ON "admin_role_assignments"("userId", "isActive");

-- CreateIndex
CREATE INDEX "admin_role_assignments_role_isActive_idx" ON "admin_role_assignments"("role", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "admin_role_assignments_userId_role_key" ON "admin_role_assignments"("userId", "role");

-- CreateIndex
CREATE INDEX "admin_action_logs_actorUserId_createdAt_idx" ON "admin_action_logs"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "admin_action_logs_targetType_targetId_idx" ON "admin_action_logs"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "admin_action_logs_action_createdAt_idx" ON "admin_action_logs"("action", "createdAt");

-- CreateIndex
CREATE INDEX "admin_action_logs_createdAt_idx" ON "admin_action_logs"("createdAt");

-- CreateIndex
CREATE INDEX "financial_reconciliations_providerName_periodStart_periodEn_idx" ON "financial_reconciliations"("providerName", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "financial_reconciliations_status_createdAt_idx" ON "financial_reconciliations"("status", "createdAt");

-- CreateIndex
CREATE INDEX "reconciliation_discrepancies_reconciliationId_resolutionSta_idx" ON "reconciliation_discrepancies"("reconciliationId", "resolutionStatus");

-- CreateIndex
CREATE INDEX "reconciliation_discrepancies_paymentTransactionId_idx" ON "reconciliation_discrepancies"("paymentTransactionId");

-- CreateIndex
CREATE INDEX "support_assignments_ticketId_isActive_idx" ON "support_assignments"("ticketId", "isActive");

-- CreateIndex
CREATE INDEX "support_assignments_assignedToUserId_isActive_idx" ON "support_assignments"("assignedToUserId", "isActive");

-- CreateIndex
CREATE INDEX "moderation_cases_targetType_targetId_idx" ON "moderation_cases"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "moderation_cases_status_createdAt_idx" ON "moderation_cases"("status", "createdAt");

-- CreateIndex
CREATE INDEX "moderation_cases_assignedToUserId_status_idx" ON "moderation_cases"("assignedToUserId", "status");

-- CreateIndex
CREATE INDEX "security_alerts_alertType_severity_status_idx" ON "security_alerts"("alertType", "severity", "status");

-- CreateIndex
CREATE INDEX "security_alerts_status_createdAt_idx" ON "security_alerts"("status", "createdAt");

-- CreateIndex
CREATE INDEX "security_alerts_userId_idx" ON "security_alerts"("userId");

-- CreateIndex
CREATE INDEX "security_alerts_expiresAt_idx" ON "security_alerts"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "push_device_tokens_tokenHash_key" ON "push_device_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "push_device_tokens_userId_isActive_platform_idx" ON "push_device_tokens"("userId", "isActive", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_key_key" ON "feature_flags"("key");

-- CreateIndex
CREATE INDEX "operational_metric_snapshots_serviceRole_createdAt_idx" ON "operational_metric_snapshots"("serviceRole", "createdAt");

-- CreateIndex
CREATE INDEX "sos_incidents_assignedToUserId_status_idx" ON "sos_incidents"("assignedToUserId", "status");

-- AddForeignKey
ALTER TABLE "sos_incidents" ADD CONSTRAINT "sos_incidents_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_role_assignments" ADD CONSTRAINT "admin_role_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_role_assignments" ADD CONSTRAINT "admin_role_assignments_grantedByUserId_fkey" FOREIGN KEY ("grantedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_action_logs" ADD CONSTRAINT "admin_action_logs_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reconciliations" ADD CONSTRAINT "financial_reconciliations_initiatedByUserId_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reconciliations" ADD CONSTRAINT "financial_reconciliations_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_discrepancies" ADD CONSTRAINT "reconciliation_discrepancies_reconciliationId_fkey" FOREIGN KEY ("reconciliationId") REFERENCES "financial_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_discrepancies" ADD CONSTRAINT "reconciliation_discrepancies_paymentTransactionId_fkey" FOREIGN KEY ("paymentTransactionId") REFERENCES "payment_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_discrepancies" ADD CONSTRAINT "reconciliation_discrepancies_compensatingJournalEntryId_fkey" FOREIGN KEY ("compensatingJournalEntryId") REFERENCES "ledger_journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_discrepancies" ADD CONSTRAINT "reconciliation_discrepancies_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_assignments" ADD CONSTRAINT "support_assignments_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_assignments" ADD CONSTRAINT "support_assignments_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_assignments" ADD CONSTRAINT "support_assignments_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_cases" ADD CONSTRAINT "moderation_cases_reportedByUserId_fkey" FOREIGN KEY ("reportedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_cases" ADD CONSTRAINT "moderation_cases_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_cases" ADD CONSTRAINT "moderation_cases_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_acknowledgedByUserId_fkey" FOREIGN KEY ("acknowledgedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_device_tokens" ADD CONSTRAINT "push_device_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Phase 6 Check Constraints & Ledger Update Immutability Guard
ALTER TABLE "feature_flags"
  ADD CONSTRAINT "chk_feature_flag_rollout_range" CHECK ("rolloutPercentage" >= 0 AND "rolloutPercentage" <= 100);

CREATE OR REPLACE FUNCTION prevent_immutable_ledger_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Ledger entries and journal entries are append-only and cannot be modified. Post a compensating journal entry instead.';
END;
$$;

CREATE TRIGGER "trg_ledger_journal_entries_immutable_update"
  BEFORE UPDATE ON "ledger_journal_entries"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_ledger_update();

CREATE TRIGGER "trg_ledger_entries_immutable_update"
  BEFORE UPDATE ON "ledger_entries"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_ledger_update();
