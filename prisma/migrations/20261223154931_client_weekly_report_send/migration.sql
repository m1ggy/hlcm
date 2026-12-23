-- Client weekly report, Phase 4 (docs/client-weekly-report-plan.md): who the
-- report is emailed to, the Monday auto-send switch, and a log of each send.
--
-- Hand-written from `prisma migrate dev --create-only` (its DROP of
-- sms_logs.body removed); ends with the tenant policies and same-org triggers.

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "weeklyReportAutoById" TEXT,
ADD COLUMN     "weeklyReportAutoSend" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "weeklyReportRecipients" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "client_weekly_report_sends" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT current_org_id(),
    "clientId" TEXT NOT NULL,
    "week" DATE NOT NULL,
    "recipients" TEXT[],
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "sentById" TEXT,
    "correspondenceId" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_weekly_report_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_weekly_report_sends_organizationId_idx" ON "client_weekly_report_sends"("organizationId");

-- CreateIndex
CREATE INDEX "client_weekly_report_sends_clientId_week_idx" ON "client_weekly_report_sends"("clientId", "week");

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_weeklyReportAutoById_fkey" FOREIGN KEY ("weeklyReportAutoById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_weekly_report_sends" ADD CONSTRAINT "client_weekly_report_sends_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_weekly_report_sends" ADD CONSTRAINT "client_weekly_report_sends_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_weekly_report_sends" ADD CONSTRAINT "client_weekly_report_sends_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

SELECT ensure_tenant_policies();
SELECT ensure_same_org_triggers();
