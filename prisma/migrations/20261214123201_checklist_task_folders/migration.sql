-- Service checklists: a task's uploads also land in a premade folder.
ALTER TABLE "work_checklist_item_templates" ADD COLUMN "folder" TEXT;
ALTER TABLE "work_tasks" ADD COLUMN "folderId" TEXT;
ALTER TABLE "work_tasks" ADD CONSTRAINT "work_tasks_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "file_folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "work_tasks_folderId_idx" ON "work_tasks"("folderId");
