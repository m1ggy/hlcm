-- Service checklists (docs/service-checklists-plan.md): checklist templates
-- kept in the managing company's workspace, a section on tasks, the template
-- name on projects made from one, and named completion notices.
--
-- Hand-written from `prisma migrate dev --create-only`; ends with the tenant
-- policies and same-org triggers every new tenant table gets.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'WORK_TASK_COMPLETED';

-- AlterTable
ALTER TABLE "work_projects" ADD COLUMN     "checklistName" TEXT;

-- AlterTable
ALTER TABLE "work_tasks" ADD COLUMN     "section" TEXT;

-- CreateTable
CREATE TABLE "work_checklist_templates" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT current_org_id(),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_checklist_item_templates" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT current_org_id(),
    "templateId" TEXT NOT NULL,
    "section" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "dueOffsetDays" INTEGER,

    CONSTRAINT "work_checklist_item_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_checklist_templates_organizationId_idx" ON "work_checklist_templates"("organizationId");

-- CreateIndex
CREATE INDEX "work_checklist_item_templates_organizationId_idx" ON "work_checklist_item_templates"("organizationId");

-- CreateIndex
CREATE INDEX "work_checklist_item_templates_templateId_idx" ON "work_checklist_item_templates"("templateId");

-- AddForeignKey
ALTER TABLE "work_checklist_templates" ADD CONSTRAINT "work_checklist_templates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_checklist_item_templates" ADD CONSTRAINT "work_checklist_item_templates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_checklist_item_templates" ADD CONSTRAINT "work_checklist_item_templates_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "work_checklist_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

SELECT ensure_tenant_policies();
SELECT ensure_same_org_triggers();
