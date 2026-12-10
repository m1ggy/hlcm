// Local dev only: a client workspace managed by CTK, for trying service
// checklists (docs/service-checklists-plan.md) end to end. Creates
// "Precious Home (demo)" (tasks-only, address precious-demo) with an owner
// login, assigns James (manager, account manager) and Maria (staff), and adds
// the starter checklists in CTK. Idempotent: skips what already exists.
//   npx tsx scripts/seed-checklist-demo.ts
import "dotenv/config";
import bcrypt from "bcryptjs";
import { systemPrisma as prisma } from "../src/lib/prisma";
import { runAsTenant, tenantDb } from "../src/lib/db";
import { createOrganization } from "../src/lib/platform";
import { addStarterChecklists } from "../src/lib/service-checklists";

const SLUG = "precious-demo";
const OWNER_EMAIL = "owner@precious-demo.local";
const PASSWORD = "ChangeMe123!";

async function main() {
  const ctk = await prisma.organization.findUniqueOrThrow({ where: { slug: "ctk" }, select: { id: true, slug: true } });
  const ctkDb = tenantDb(ctk.id);
  const admin = await ctkDb.user.findFirstOrThrow({ where: { email: "admin@hclm.local" } });
  const james = await ctkDb.user.findFirstOrThrow({ where: { email: "james@hclm.local" } });
  const maria = await ctkDb.user.findFirstOrThrow({ where: { email: "maria@hclm.local" } });

  let org = await prisma.organization.findUnique({ where: { slug: SLUG }, select: { id: true, slug: true } });
  if (!org) {
    const r = await createOrganization(
      {
        name: "Precious Home (demo)",
        slug: SLUG,
        kind: "TASKS",
        managedByOrgId: ctk.id,
        ownerName: "Grace Owner",
        ownerEmail: OWNER_EMAIL,
        ownerPassword: "generate",
        assign: [
          { homeUserId: james.id, role: "MANAGER", canAssign: true },
          { homeUserId: maria.id, role: "STAFF", canAssign: false },
        ],
      },
      { id: admin.id, name: admin.name }
    );
    if (r.assignErrors.length) console.warn("Assignment problems:", r.assignErrors);
    org = r.org;
    console.log(`Created workspace ${SLUG}`);
  } else {
    console.log(`Workspace ${SLUG} already exists`);
  }
  // A known password for the client's owner, so the client side can be tried too.
  await tenantDb(org.id).user.updateMany({ where: { email: OWNER_EMAIL }, data: { passwordHash: await bcrypt.hash(PASSWORD, 12) } });

  const added = await runAsTenant(ctk, () => addStarterChecklists({ userId: admin.id, role: "ADMIN" }));
  console.log(added.length ? `Added checklists: ${added.join(", ")}` : "Starter checklists already there");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
