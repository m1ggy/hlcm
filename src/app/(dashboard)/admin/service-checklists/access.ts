import { notFound } from "next/navigation";
import { blockCaregiverRoute, requireSession } from "@/lib/rbac";

const MANAGERS = ["OWNER", "ADMIN", "DEVELOPER", "MANAGER"];

/** Admin → Service checklists is for managers; anyone else gets a 404. */
export async function requireChecklistManager() {
  await blockCaregiverRoute();
  const session = await requireSession();
  if (!MANAGERS.includes(session.user.role)) notFound();
  return session;
}
