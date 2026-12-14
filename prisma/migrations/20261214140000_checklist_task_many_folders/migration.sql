-- Service checklists: a task can list several folders; the uploader picks
-- one per upload. Replaces the single folder link, keeping existing links.

ALTER TABLE "work_checklist_item_templates" ADD COLUMN "folders" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "work_checklist_item_templates" SET "folders" = ARRAY["folder"] WHERE "folder" IS NOT NULL;
ALTER TABLE "work_checklist_item_templates" DROP COLUMN "folder";

ALTER TABLE "work_tasks" ADD COLUMN "folderIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "work_tasks" SET "folderIds" = ARRAY["folderId"] WHERE "folderId" IS NOT NULL;
ALTER TABLE "work_tasks" DROP CONSTRAINT "work_tasks_folderId_fkey";
DROP INDEX "work_tasks_folderId_idx";
ALTER TABLE "work_tasks" DROP COLUMN "folderId";
