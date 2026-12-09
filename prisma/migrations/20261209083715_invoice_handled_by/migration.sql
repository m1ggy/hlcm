-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "handledById" TEXT;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Same-org trigger for the new user FK (see same-org-triggers.test.ts).
SELECT ensure_same_org_triggers();
