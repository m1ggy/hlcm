-- Service checklists: premade folders (docs/service-checklists-plan.md).
ALTER TABLE "file_folders" ADD COLUMN "description" TEXT;
ALTER TABLE "work_checklist_templates" ADD COLUMN "folders" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "work_projects" ADD COLUMN "checklistFolderId" TEXT;
