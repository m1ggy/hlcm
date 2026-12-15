-- Service checklists: a task that needs a file before it can be marked done.
ALTER TABLE "work_checklist_item_templates" ADD COLUMN "needsFile" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "work_tasks" ADD COLUMN "needsFile" BOOLEAN NOT NULL DEFAULT false;
