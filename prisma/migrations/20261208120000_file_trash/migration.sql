-- File Trash (src/lib/file-trash.ts): deleting a file or folder moves it to
-- the Trash; it's purged for good 30 days later.

-- AlterTable
ALTER TABLE "file_assets" ADD COLUMN "deletedAt" TIMESTAMP(3),
ADD COLUMN "deletedById" TEXT;

-- AlterTable
ALTER TABLE "file_folders" ADD COLUMN "deletedAt" TIMESTAMP(3),
ADD COLUMN "deletedById" TEXT;

-- AddForeignKey
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

SELECT ensure_same_org_triggers();
