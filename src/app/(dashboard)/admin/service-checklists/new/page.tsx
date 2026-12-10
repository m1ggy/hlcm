import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { ServiceChecklistEditor } from "@/components/admin/service-checklist-editor";
import { requireChecklistManager } from "../access";

export default async function NewServiceChecklistPage() {
  await requireChecklistManager();
  return (
    <div className="space-y-6">
      <Link href="/admin/service-checklists" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> Service checklists
      </Link>
      <h1 className="text-2xl font-semibold">New service checklist</h1>
      <ServiceChecklistEditor />
    </div>
  );
}
