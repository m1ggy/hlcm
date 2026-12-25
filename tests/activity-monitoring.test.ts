import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.AUTH_SECRET ??= "test-secret-for-agent-tokens-0123456789";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const sessionUser = vi.hoisted(() => ({ current: null as null | { id: string; role: string } }));
// Not importOriginal — the real module pulls in next-auth, which doesn't load outside Next.
vi.mock("@/lib/rbac", () => {
  class ForbiddenError extends Error {}
  class UnauthorizedError extends Error {}
  const session = async () => {
    if (!sessionUser.current) throw new UnauthorizedError("Unauthorized");
    return { user: { ...sessionUser.current, name: "Tester" } };
  };
  return {
    ROLES: ["DEVELOPER", "OWNER", "ADMIN", "ACCOUNTANT", "MANAGER", "STAFF", "CLIENT", "CAREGIVER"],
    requireSession: session,
    requireRole: session,
    isSuperuser: (role: string) => role === "OWNER" || role === "DEVELOPER",
    isAdmin: (role: string) => ["OWNER", "DEVELOPER", "ADMIN", "ACCOUNTANT"].includes(role),
    isManagement: (role: string) => ["OWNER", "DEVELOPER", "ADMIN", "ACCOUNTANT", "MANAGER"].includes(role),
    isTrackedRole: (role: string) => !!role && role !== "CAREGIVER" && role !== "CLIENT",
    ForbiddenError,
    UnauthorizedError,
  };
});

import bcrypt from "bcryptjs";
import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { assignToWorkspace } from "@/lib/workspace-assignments";
import { POST as login } from "@/app/api/agent/login/route";
import { POST as consent } from "@/app/api/agent/consent/route";
import { POST as clock } from "@/app/api/agent/clock/route";
import { POST as intervals } from "@/app/api/agent/intervals/route";
import { GET as me } from "@/app/api/agent/me/route";
import { POST as refresh } from "@/app/api/agent/refresh/route";
import { clockIn } from "@/lib/actions/time-entries";
import { setRequireDesktopClock } from "@/lib/actions/activity";
import { getTeamActivity } from "@/lib/activity-data";
import { saveMonitoringSettings } from "@/lib/actions/monitoring-settings";
import { breakResumeTime } from "@/lib/time-clock";
import { fitToSession } from "@/lib/agent-sessions";

// Activity monitoring scope v2 (docs/activity-monitoring-plan.md): per
// workspace, add-on + switch, never linked accounts, tokens bound to their
// workspace, no keyboard/mouse data.

const HOME = { id: "org_am_home", slug: "am-home", name: "Managing Co" };
const CLIENT = { id: "org_am_client", slug: "am-client", name: "Client Co" };
const OFF = { id: "org_am_off", slug: "am-off", name: "No Add-on Co" };
const PASSWORD = "Correct-horse-1";

const ids: Record<string, string> = {};

function post(body: unknown, token?: string) {
  return new Request("http://test.local/api/agent", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9", ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
}
const device = { name: "Laptop", os: "win32", appVersion: "1.0.0" };

async function signIn(org: typeof HOME, email: string) {
  const res = await runAsTenant(org, () => login(post({ email, password: PASSWORD, device })));
  return { status: res.status, body: (await res.json()) as { accessToken?: string; deviceId?: string; refreshToken?: string; error?: string } };
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: [CLIENT.id, HOME.id, OFF.id] } } });
  await prisma.organization.create({ data: { ...HOME, activityMonitoringAddon: true, activityMonitoringEnabled: true } });
  await prisma.organization.create({
    data: { ...CLIENT, kind: "TASKS", managedByOrgId: HOME.id, activityMonitoringAddon: true, activityMonitoringEnabled: true },
  });
  await prisma.organization.create({ data: { ...OFF, activityMonitoringAddon: false, activityMonitoringEnabled: true } });
  for (const o of [HOME, CLIENT, OFF]) forgetOrg(o.slug);

  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const h = tenantDb(HOME.id);
  ids.owner = (await h.user.create({ data: { name: "Olive Owner", email: "olive@am-home.test", passwordHash, role: "OWNER" } })).id;
  ids.staff = (await h.user.create({ data: { name: "Sam Staff", email: "sam@am-home.test", passwordHash, role: "STAFF" } })).id;
  ids.caregiver = (await h.user.create({ data: { name: "Cara Giver", email: "cara@am-home.test", passwordHash, role: "CAREGIVER" } })).id;
  const by = { userId: ids.owner, orgId: HOME.id, role: "OWNER", name: "Olive Owner" };
  await assignToWorkspace(by, { orgId: CLIENT.id, homeUserId: ids.staff, role: "STAFF", canAssign: false });

  const c = tenantDb(CLIENT.id);
  ids.clientOwner = (await c.user.create({ data: { name: "Cleo Client", email: "cleo@am-client.test", passwordHash, role: "OWNER" } })).id;
  // Sam's linked account in the client workspace — given a known password
  // here only so the test reaches the "never a linked account" rule.
  const linked = await c.user.findFirstOrThrow({ where: { email: "sam@am-home.test" } });
  await c.user.update({ where: { id: linked.id }, data: { passwordHash } });
  ids.linked = linked.id;

  await tenantDb(OFF.id).user.create({ data: { name: "Otto Off", email: "otto@am-off.test", passwordHash, role: "STAFF" } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("desktop sign-in per workspace", () => {
  it("signs in the workspace's own staff and logs it in the sign-in history", async () => {
    const { status, body } = await signIn(HOME, "sam@am-home.test");
    expect(status).toBe(200);
    expect(body.accessToken).toBeTruthy();
    const event = await tenantDb(HOME.id).loginEvent.findFirst({ where: { userId: ids.staff }, orderBy: { createdAt: "desc" } });
    expect(event).toMatchObject({ success: true, method: "desktop_app", os: "Windows", deviceType: "DESKTOP" });
  });

  it("refuses caregivers", async () => {
    const { status, body } = await signIn(HOME, "cara@am-home.test");
    expect(status).toBe(403);
    expect(body.error).toMatch(/isn't used for your account/);
  });

  it("refuses a workspace without the add-on", async () => {
    const { status, body } = await signIn(OFF, "otto@am-off.test");
    expect(status).toBe(403);
    expect(body.error).toMatch(/isn't switched on/);
  });

  it("never tracks a linked account: sends them to their own company's workspace", async () => {
    const { status, body } = await signIn(CLIENT, "sam@am-home.test");
    expect(status).toBe(403);
    expect(body.error).toMatch(/your company's workspace/);
  });

  it("only accepts a token on the workspace that issued it", async () => {
    const { body } = await signIn(HOME, "sam@am-home.test");
    const atHome = await runAsTenant(HOME, () => me(new Request("http://test.local/api/agent/me", { headers: { authorization: `Bearer ${body.accessToken}` } })));
    expect(atHome.status).toBe(200);
    const atClient = await runAsTenant(CLIENT, () => me(new Request("http://test.local/api/agent/me", { headers: { authorization: `Bearer ${body.accessToken}` } })));
    expect(atClient.status).toBe(401);
  });
});

describe("refreshing the app's sign-in", () => {
  async function refreshWith(deviceId: string, refreshToken: string) {
    const res = await runAsTenant(HOME, () => refresh(post({ deviceId, refreshToken })));
    return { status: res.status, body: (await res.json()) as { refreshToken?: string } };
  }
  const revokedAt = (id: string) => prisma.agentDevice.findUniqueOrThrow({ where: { id } }).then((d) => d.revokedAt);

  it("accepts the replaced token once if the app never got the reply", async () => {
    const { body } = await signIn(HOME, "sam@am-home.test");
    const first = body.refreshToken!;
    const lost = await refreshWith(body.deviceId!, first);
    expect(lost.status).toBe(200);
    // The reply was lost: the app tries again with the token it still has.
    const retried = await refreshWith(body.deviceId!, first);
    expect(retried.status).toBe(200);
    expect(retried.body.refreshToken).not.toBe(lost.body.refreshToken);
    // The retry's token works; the one from the lost reply doesn't.
    expect((await refreshWith(body.deviceId!, retried.body.refreshToken!)).status).toBe(200);
    expect(await revokedAt(body.deviceId!)).toBeNull();
  });

  it("signs the device out when a replaced token comes back a second time", async () => {
    const { body } = await signIn(HOME, "sam@am-home.test");
    const first = body.refreshToken!;
    await refreshWith(body.deviceId!, first);
    expect((await refreshWith(body.deviceId!, first)).status).toBe(200);
    expect((await refreshWith(body.deviceId!, first)).status).toBe(401);
    expect(await revokedAt(body.deviceId!)).not.toBeNull();
  });

  it("signs the device out when the replaced token comes back after the grace period", async () => {
    const { body } = await signIn(HOME, "sam@am-home.test");
    const first = body.refreshToken!;
    await refreshWith(body.deviceId!, first);
    await prisma.agentDevice.update({ where: { id: body.deviceId! }, data: { rotatedAt: new Date(Date.now() - 11 * 60_000) } });
    expect((await refreshWith(body.deviceId!, first)).status).toBe(401);
    expect(await revokedAt(body.deviceId!)).not.toBeNull();
  });
});

describe("clocking and tracking from the app", () => {
  let token = "";
  let entryId = "";

  beforeAll(async () => {
    token = (await signIn(HOME, "sam@am-home.test")).body.accessToken!;
  });

  it("needs the workspace's notice accepted before clocking in", async () => {
    const refused = await runAsTenant(HOME, () => clock(post({ action: "in" }, token)));
    expect(refused.status).toBe(400);

    const state = await (await runAsTenant(HOME, () => me(new Request("http://test.local/api/agent/me", { headers: { authorization: `Bearer ${token}` } })))).json();
    expect(state.policy.text).toMatch(/never records keyboard or mouse input/);
    expect(state.autoClockOutIdleMinutes).toBe(365 * 24 * 60);
    const accepted = await runAsTenant(HOME, () => consent(post({ policyVersion: state.policy.version }, token)));
    expect(accepted.status).toBe(200);

    const res = await runAsTenant(HOME, () => clock(post({ action: "in" }, token)));
    const body = await res.json();
    expect(body.status).toBe("CLOCKED_IN");
    expect(body.openEntry.trackingThisDevice).toBe(true);
    entryId = body.openEntry.id;
  });

  it("stores app usage only — keyboard/mouse fields an older app sends are dropped", async () => {
    const start = new Date(Date.now() - 60_000);
    const res = await runAsTenant(HOME, () =>
      intervals(
        post(
          {
            intervals: [
              {
                clientId: "iv-1",
                timeEntryId: entryId,
                start: start.toISOString(),
                end: new Date(start.getTime() + 30_000).toISOString(),
                keyCount: 99,
                mouseCount: 12,
                apps: [{ app: "Code", title: "plan.md", seconds: 30, activeSeconds: 20 }],
              },
            ],
          },
          token
        )
      )
    );
    expect(await res.json()).toEqual({ accepted: ["iv-1"], rejected: [] });
    const row = await tenantDb(HOME.id).activityInterval.findFirstOrThrow({ where: { clientId: "iv-1" } });
    expect(row.apps).toEqual([{ app: "Code", title: "plan.md", seconds: 30 }]);
    expect(row.organizationId).toBe(HOME.id);
  });

  it("keeps activity from a computer whose clock runs ahead, moved back to when it happened", async () => {
    // The computer's clock is 5 minutes fast: the interval that just ended
    // claims to end 5 minutes from now.
    const ahead = 5 * 60_000;
    const end = new Date(Date.now() + ahead);
    const res = await runAsTenant(HOME, () =>
      intervals(
        post(
          { intervals: [{ clientId: "iv-fast", timeEntryId: entryId, start: new Date(end.getTime() - 20_000).toISOString(), end: end.toISOString(), apps: [{ app: "Code", title: "x", seconds: 20 }] }] },
          token
        )
      )
    );
    expect(await res.json()).toEqual({ accepted: ["iv-fast"], rejected: [] });
    const row = await tenantDb(HOME.id).activityInterval.findFirstOrThrow({ where: { clientId: "iv-fast" } });
    expect(Math.abs(row.end.getTime() - Date.now())).toBeLessThan(10_000);
    // Kept within the session (which only just started in this test).
    const open = await tenantDb(HOME.id).timeEntry.findUniqueOrThrow({ where: { id: entryId } });
    expect(row.start.getTime()).toBeGreaterThanOrEqual(open.clockIn.getTime());
  });

  it("an older app's back-dated clock-out ends the session then, marked automatic", async () => {
    const open = await tenantDb(HOME.id).timeEntry.findUniqueOrThrow({ where: { id: entryId } });
    const at = new Date(open.clockIn.getTime() + 1);
    const res = await runAsTenant(HOME, () => clock(post({ action: "out", at: at.toISOString() }, token)));
    expect(res.status).toBe(200);
    const entry = await tenantDb(HOME.id).timeEntry.findUniqueOrThrow({ where: { id: entryId } });
    expect(entry.clockOut?.getTime()).toBe(at.getTime());
    expect(entry.autoClosed).toBe(true);
    expect(entry.source).toBe("AGENT");
  });

  it("welcome back: ending a break from the prompt starts work when the person came back", async () => {
    const h = tenantDb(HOME.id);
    const run = (body: unknown) => runAsTenant(HOME, async () => (await clock(post(body, token))).json());
    const MIN = 60_000;

    // On a break that started 20 minutes ago; back at the computer 10 minutes ago.
    await run({ action: "in" });
    await run({ action: "break-start" });
    const brk = await h.breakEntry.findFirstOrThrow({ where: { userId: ids.staff, breakEnd: null } });
    await h.breakEntry.update({ where: { id: brk.id }, data: { breakStart: new Date(Date.now() - 20 * MIN) } });
    const cameBack = new Date(Date.now() - 10 * MIN);
    const state = await run({ action: "break-end", at: cameBack.toISOString() });
    expect(state.status).toBe("CLOCKED_IN");
    expect((await h.breakEntry.findUniqueOrThrow({ where: { id: brk.id } })).breakEnd?.getTime()).toBe(cameBack.getTime());
    const resumed = await h.timeEntry.findUniqueOrThrow({ where: { id: state.openEntry.id } });
    expect(resumed.clockIn.getTime()).toBe(cameBack.getTime());
    expect(resumed.source).toBe("AGENT");

    // A prompt left for 90 minutes credits at most 30 of them.
    await run({ action: "break-start" });
    const long = await h.breakEntry.findFirstOrThrow({ where: { userId: ids.staff, breakEnd: null } });
    await h.breakEntry.update({ where: { id: long.id }, data: { breakStart: new Date(Date.now() - 120 * MIN) } });
    const before = Date.now();
    const late = await run({ action: "break-end", at: new Date(Date.now() - 90 * MIN).toISOString() });
    const lateIn = (await h.timeEntry.findUniqueOrThrow({ where: { id: late.openEntry.id } })).clockIn.getTime();
    expect(lateIn).toBeGreaterThanOrEqual(before - 30 * MIN);
    expect(lateIn).toBeLessThanOrEqual(Date.now() - 30 * MIN + 1000);

    await run({ action: "out" });
  });

  it("welcome back: the resume time stays inside the break and never in the future", () => {
    const now = new Date("2026-11-30T15:00:00Z");
    const start = new Date("2026-11-30T14:50:00Z");
    expect(breakResumeTime(start, now)).toEqual(now);
    expect(breakResumeTime(start, now, new Date("2026-11-30T14:55:00Z"))).toEqual(new Date("2026-11-30T14:55:00Z"));
    // Before the break began → the break's start.
    expect(breakResumeTime(start, now, new Date("2026-11-30T14:00:00Z"))).toEqual(start);
    // In the future → now.
    expect(breakResumeTime(start, now, new Date("2026-11-30T16:00:00Z"))).toEqual(now);
    // Garbage → now.
    expect(breakResumeTime(start, now, new Date("nope"))).toEqual(now);
  });

  it("blocks web clock-in once the owner requires the app", async () => {
    sessionUser.current = { id: ids.owner, role: "OWNER" };
    await runAsTenant(HOME, () => setRequireDesktopClock(ids.staff, true));
    sessionUser.current = { id: ids.staff, role: "STAFF" };
    await expect(runAsTenant(HOME, () => clockIn())).rejects.toThrow(/desktop app/);
  });
});

describe("who the owner sees", () => {
  it("lists the workspace's own people, never linked accounts, and only for the owner", async () => {
    sessionUser.current = { id: ids.clientOwner, role: "OWNER" };
    const { rows } = await runAsTenant(CLIENT, () => getTeamActivity());
    expect(rows.map((r) => r.id)).toEqual([ids.clientOwner]);
    expect(rows.some((r) => r.id === ids.linked)).toBe(false);

    sessionUser.current = { id: ids.staff, role: "STAFF" };
    await expect(runAsTenant(HOME, () => getTeamActivity())).rejects.toThrow();
  });

  it("can't set app-only clock-in for a linked account", async () => {
    sessionUser.current = { id: ids.clientOwner, role: "OWNER" };
    await expect(runAsTenant(CLIENT, () => setRequireDesktopClock(ids.linked, true))).rejects.toThrow(/isn't tracked/);
  });
});

describe("the owner's switch", () => {
  it("a changed notice has to be accepted again", async () => {
    const token = (await signIn(HOME, "sam@am-home.test")).body.accessToken!;
    const read = async () =>
      (await (await runAsTenant(HOME, () => me(new Request("http://test.local/api/agent/me", { headers: { authorization: `Bearer ${token}` } })))).json()).policy;
    expect((await read()).accepted).toBe(true);

    sessionUser.current = { id: ids.owner, role: "OWNER" };
    const result = await runAsTenant(HOME, () => saveMonitoringSettings({ enabled: true, policy: "Our own notice." }));
    expect(result.ok).toBe(true);
    const policy = await read();
    expect(policy).toMatchObject({ text: "Our own notice.", accepted: false });
  });

  it("switching it off stops desktop sign-in and lets everyone clock in on the web again", async () => {
    sessionUser.current = { id: ids.owner, role: "OWNER" };
    await runAsTenant(HOME, () => saveMonitoringSettings({ enabled: false, policy: "Our own notice." }));
    const { status } = await signIn(HOME, "sam@am-home.test");
    expect(status).toBe(403);

    sessionUser.current = { id: ids.staff, role: "STAFF" };
    const entry = await runAsTenant(HOME, () => clockIn());
    expect(entry.source).toBe("WEB");
  });

  it("can't be switched on without the add-on", async () => {
    const otto = await tenantDb(OFF.id).user.findFirstOrThrow({ where: { email: "otto@am-off.test" } });
    await tenantDb(OFF.id).user.update({ where: { id: otto.id }, data: { role: "OWNER" } });
    sessionUser.current = { id: otto.id, role: "OWNER" };
    const result = await runAsTenant(OFF, () => saveMonitoringSettings({ enabled: true, policy: "" }));
    expect(result).toMatchObject({ ok: false });
  });
});

describe("fitToSession", () => {
  const clockIn = new Date("2026-11-30T11:00:00Z");
  const clockOut = new Date("2026-11-30T15:00:00Z");
  const now = new Date("2026-11-30T16:00:00Z");
  const at = (hhmm: string) => new Date(`2026-11-30T${hhmm}:00Z`);

  it("leaves times inside the session alone, give or take a minute", () => {
    expect(fitToSession({ clockIn, clockOut }, at("11:00"), at("11:30"), now)).toEqual({ start: at("11:00"), end: at("11:30") });
    expect(fitToSession({ clockIn, clockOut }, new Date(clockIn.getTime() - 30_000), at("11:30"), now).start).toEqual(new Date(clockIn.getTime() - 30_000));
  });

  it("moves the last interval of a fast clock back to clock-out", () => {
    expect(fitToSession({ clockIn, clockOut }, at("14:40"), at("15:10"), now)).toEqual({ start: at("14:30"), end: at("15:00") });
  });

  it("moves a slow clock's times forward, never before clock-in or past clock-out", () => {
    expect(fitToSession({ clockIn, clockOut }, at("10:50"), at("11:20"), now)).toEqual({ start: at("11:00"), end: at("11:30") });
    expect(fitToSession({ clockIn, clockOut: null }, at("10:50"), at("10:50"), now)).toEqual({ start: at("11:00"), end: at("11:00") });
  });

  it("refuses intervals that would mostly be cut off to fit (a clock that jumped mid-session)", () => {
    // Dec 24: clocked in 15:04:43, the computer's clock jumped ~17 h a minute
    // later and the app sent 30-min intervals from clock-in onward at once.
    const jumpIn = new Date("2026-12-24T15:04:43Z");
    const serverNow = new Date("2026-12-24T15:05:42Z");
    const later = (min: number) => new Date(jumpIn.getTime() + min * 60_000);
    expect(() => fitToSession({ clockIn: jumpIn, clockOut: null }, later(0), later(30), serverNow)).toThrow(/Outside/);
    expect(() => fitToSession({ clockIn: jumpIn, clockOut: null }, later(300), later(330), serverNow)).toThrow(/Outside/);
    // An interval that only needs moving is still kept.
    expect(fitToSession({ clockIn, clockOut }, at("10:58"), at("11:28"), now).start).toEqual(clockIn);
  });

  it("refuses a clock more than 12 hours off", () => {
    expect(() => fitToSession({ clockIn, clockOut }, at("14:00"), new Date("2026-12-01T05:00:00Z"), now)).toThrow(/Outside/);
  });
});
