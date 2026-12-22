import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { crc32, inflateRawSync } from "node:zlib";

// The weekly report for people (docs/client-weekly-report-plan.md, Phase 3):
// default week, the Reports list, one client's PDF and "Download all".

const who = vi.hoisted(() => ({ user: { id: "", organizationId: "", role: "STAFF", name: "Mo Manager" } }));
// The real module pulls in next-auth, which doesn't load outside Next.
vi.mock("@/lib/rbac", () => {
  class ForbiddenError extends Error {}
  class UnauthorizedError extends Error {}
  return {
    ForbiddenError,
    UnauthorizedError,
    requireRole: async (roles: string[]) => {
      if (!roles.includes(who.user.role) && who.user.role !== "DEVELOPER" && who.user.role !== "OWNER") throw new ForbiddenError();
      return { user: who.user };
    },
  };
});

import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { setWorkspaceClient } from "@/lib/workspace-assignments";
import { addDays } from "@/lib/work-summary";
import { ForbiddenError } from "@/lib/rbac";
import { createZip } from "@/lib/zip";
import {
  lastWeekMonday,
  listWeeklyReports,
  parseWeek,
  renderAllWeeklyReports,
  renderClientWeeklyReport,
  weekChoices,
} from "@/lib/client-weekly-report-export";
import { pdfText } from "./pdf-text";
import { WEEKLY_REPORTS_FOR_EVERYONE, canSeeWeeklyReports } from "@/lib/client-weekly-report-access";

const HOME = { id: "org_cwe_home", slug: "cwe-home", name: "CWE Home" };
const LINKED = { id: "org_cwe_ws", slug: "cwe-ws", name: "Busy Workspace" };
const LOOSE = { id: "org_cwe_loose", slug: "cwe-loose", name: "Loose Workspace" };
const inHome = <T,>(fn: () => Promise<T>) => runAsTenant(HOME, fn);
const MONDAY = lastWeekMonday("UTC");

let busy = "";
let quiet = "";

/** The files in a zip, read back with zlib (local headers in order). */
function unzip(buf: Buffer) {
  const files: { name: string; data: Buffer }[] = [];
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const crc = buf.readUInt32LE(at + 14);
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const extra = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString("utf8");
    const start = at + 30 + nameLen + extra;
    const data = inflateRawSync(buf.subarray(start, start + size));
    expect(crc32(data) >>> 0).toBe(crc);
    files.push({ name, data });
    at = start + size;
  }
  expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
  return files;
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: [LINKED.id, LOOSE.id, HOME.id] } } });
  await prisma.organization.create({ data: { ...HOME, timezone: "UTC" } });
  for (const o of [LINKED, LOOSE]) await prisma.organization.create({ data: { ...o, kind: "TASKS", managedByOrgId: HOME.id, timezone: "UTC" } });
  for (const o of [HOME, LINKED, LOOSE]) forgetOrg(o.slug);
  const h = tenantDb(HOME.id);
  const ada = (await h.user.create({ data: { name: "Ada Admin", email: "ada@cwe-home.test", passwordHash: "x", role: "ADMIN" } })).id;
  const mo = (await h.user.create({ data: { name: "Mo Manager", email: "mo@cwe-home.test", passwordHash: "x", role: "STAFF" } })).id;
  who.user = { id: mo, organizationId: HOME.id, role: "DEVELOPER", name: "Mo Manager" };

  busy = (await h.client.create({ data: { name: "Busy Bee", businessName: "Busy Bee Care LLC", createdById: ada } })).id;
  quiet = (await h.client.create({ data: { name: "Quiet Co", createdById: ada } })).id;
  await h.client.create({ data: { name: "Nothing Going On", createdById: ada } }); // no application, no workspace: not listed
  const app = await h.application.create({ data: { name: "Busy license", clientId: busy, assignedUserId: mo, createdById: ada } });
  await h.application.create({ data: { name: "Quiet license", clientId: quiet, assignedUserId: mo, createdById: ada } });
  await h.eodReport.create({
    data: {
      userId: mo,
      reportDate: new Date(`${addDays(MONDAY, 2)}T00:00:00Z`),
      status: "SUBMITTED",
      submittedAt: new Date(),
      items: { create: [{ title: "Called the state", workDone: "Application received", clientId: busy, applicationId: app.id, clientVisible: true }] },
    },
  });
  await setWorkspaceClient({ userId: ada, orgId: HOME.id, role: "ADMIN" }, LINKED.id, busy);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("weeks", () => {
  it("defaults to last week and only accepts Mondays", () => {
    const now = new Date("2026-12-23T12:00:00Z"); // a Wednesday
    expect(lastWeekMonday("UTC", now)).toBe("2026-12-14");
    expect(parseWeek("2026-12-07", "UTC")).toBe("2026-12-07");
    expect(parseWeek("2026-12-08", "UTC")).toBe(lastWeekMonday("UTC"));
    expect(parseWeek("nonsense", "UTC")).toBe(lastWeekMonday("UTC"));
    const choices = weekChoices("UTC", 4, now);
    expect(choices).toEqual(["2026-12-14", "2026-12-07", "2026-11-30", "2026-11-23", "2026-12-21"]);
  });
});

describe("zip", () => {
  it("round-trips files and keeps duplicate names apart", () => {
    const files = unzip(createZip([
      { name: "a.pdf", data: new TextEncoder().encode("first") },
      { name: "a.pdf", data: new TextEncoder().encode("second") },
      { name: "notes.txt", data: new Uint8Array(0) },
    ]));
    expect(files.map((f) => [f.name, f.data.toString()])).toEqual([
      ["a.pdf", "first"],
      ["a (2).pdf", "second"],
      ["notes.txt", ""],
    ]);
  });
});

describe("the Reports list", () => {
  it("lists clients with an application or a linked workspace, with the week's numbers", async () => {
    const { monday, rows, unlinked } = await inHome(() => listWeeklyReports(MONDAY));
    expect(monday).toBe(MONDAY);
    expect(rows.map((r) => [r.name, r.quiet, r.totals.updates, r.workspaces])).toEqual([
      ["Busy Bee Care LLC", false, 1, [LINKED.name]],
      ["Quiet Co", true, 0, []],
    ]);
    expect(unlinked.map((w) => w.name)).toEqual([LOOSE.name]);
  });

  it("is for developers only until it's switched on for everyone", async () => {
    const before = who.user.role;
    for (const role of ["CLIENT", "STAFF", "ADMIN"]) {
      who.user.role = role;
      await expect(inHome(() => listWeeklyReports(MONDAY))).rejects.toBeInstanceOf(ForbiddenError);
      await expect(inHome(() => renderClientWeeklyReport(busy, MONDAY))).rejects.toBeInstanceOf(ForbiddenError);
    }
    who.user.role = before;
    expect(canSeeWeeklyReports("DEVELOPER")).toBe(true);
    expect(canSeeWeeklyReports("STAFF")).toBe(WEEKLY_REPORTS_FOR_EVERYONE);
  });
});

describe("the PDFs", () => {
  it("renders one client's report, named after the client and week", async () => {
    const { bytes, filename } = await inHome(() => renderClientWeeklyReport(busy, MONDAY));
    expect(filename).toBe(`busy-bee-care-llc-weekly-report-${MONDAY}.pdf`);
    const text = pdfText(bytes);
    expect(text).toContain("Busy Bee Care LLC");
    expect(text).toContain("Called the state: Application received");
    expect(text).toContain("Prepared by Mo Manager");
  });

  it("zips every client with activity for Download all; quiet ones only when asked", async () => {
    const all = await inHome(() => renderAllWeeklyReports(MONDAY));
    expect(all.filename).toBe(`weekly-reports-${MONDAY}.zip`);
    expect(unzip(all.bytes).map((f) => f.name)).toEqual([`busy-bee-care-llc-weekly-report-${MONDAY}.pdf`]);
    const withQuiet = await inHome(() => renderAllWeeklyReports(MONDAY, { includeQuiet: true }));
    const files = unzip(withQuiet.bytes);
    expect(files).toHaveLength(2);
    expect(pdfText(files[1].data)).toContain("No activity recorded this week.");
  });
});
