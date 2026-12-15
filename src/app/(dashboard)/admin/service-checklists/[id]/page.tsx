import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getChecklistTemplate } from "@/lib/service-checklists";
import { ServiceChecklistEditor } from "@/components/admin/service-checklist-editor";
import { requireChecklistManager } from "../access";

export default async function ServiceChecklistPage({ params }: { params: Promise<{ id: string }> }) {
  await requireChecklistManager();
  const { id } = await params;
  const template = await getChecklistTemplate(id);
  if (!template) notFound();
  return (
    <div className="space-y-6">
      <Link href="/admin/service-checklists" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> Service checklists
      </Link>
      <h1 className="text-2xl font-semibold">{template.name}</h1>
      <ServiceChecklistEditor
        key={template.updatedAt.toISOString()}
        template={{
          id: template.id,
          name: template.name,
          description: template.description,
          active: template.active,
          items: template.items.map((i) => ({ section: i.section, title: i.title, description: i.description, dueOffsetDays: i.dueOffsetDays, folders: i.folders, needsFile: i.needsFile })),
          folders: template.folders,
        }}
      />
    </div>
  );
}
