import Link from "next/link";
import { notFound } from "next/navigation";
import { blockCaregiverRoute, requireSession } from "@/lib/rbac";
import { listAssignableStaff, listAssignments, listClientPeople, listEveningTexts, listManagedWorkspaces } from "@/lib/workspace-assignments";
import { ClientTextSignups } from "@/components/workspaces/client-text-signups";
import { switchingAvailable } from "@/lib/workspace-switch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageInfoButton } from "@/components/shared/page-info-button";
import { AssignStaffDialog } from "@/components/workspaces/assign-staff-dialog";
import { RemoveAssignmentButton } from "@/components/workspaces/remove-assignment-button";
import { AddChecklistDialog } from "@/components/workspaces/add-checklist-dialog";
import { listWorkspaceChecklists } from "@/lib/service-checklists";
import { UserFacingError } from "@/lib/user-facing-error";
import { db } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { LinkClientSelect } from "@/components/workspaces/link-client-select";
import { WorkspaceListNav } from "@/components/workspaces/workspace-list-nav";
import { RemoveChecklistButton } from "@/components/workspaces/remove-checklist-button";
import { ClientWorkspacesHeader } from "@/components/workspaces/client-workspaces-tabs";
import { OpenInWorkspace } from "@/components/workspaces/open-in-workspace";
import { Phone, PhoneOff } from "lucide-react";

const formatDate = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const formatDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const formatTime = (d: Date, timeZone: string | null) =>
  d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", ...(timeZone ? { timeZone } : {}) });

// The managing company's side of docs/workspace-tasks-plan.md, Phase 1:
// which of its people work in which client workspace. Admins see every
// workspace it manages; managers too, but add staff only, like account
// managers, who see only theirs.
export default async function ClientWorkspacesPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  await blockCaregiverRoute();
  const session = await requireSession();
  const actor = { userId: session.user.id, orgId: session.user.organizationId, role: session.user.role, name: session.user.name };
  const workspaces = await listManagedWorkspaces(actor);
  if (workspaces.length === 0) notFound();

  const { w } = await searchParams;
  const selected = workspaces.find((x) => x.slug === w) ?? workspaces[0];
  const [assignments, staff, clientPeople, evening, checklists, ourClients] = await Promise.all([
    listAssignments(actor, selected.id),
    listAssignableStaff(actor),
    selected.kind === "TASKS" ? listClientPeople(actor, selected.id) : null,
    selected.kind === "TASKS" ? listEveningTexts(actor, selected.id) : null,
    // Service checklists (docs/service-checklists-plan.md): managers and account managers.
    listWorkspaceChecklists(actor, selected.id).catch((e) => {
      if (e instanceof UserFacingError) return null;
      throw e;
    }),
    // Linking the workspace to our own Client record (Phase 2b): admins.
    selected.level === "admin" ? db.client.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : null,
  ]);
  const active = assignments.filter((a) => a.active);
  const ended = assignments.filter((a) => !a.active);
  const assignedIds = new Set(active.map((a) => a.homeUserId));
  const isAdmin = selected.level === "admin";
  const eveningTexts = evening?.texts ?? null;
  const phoneCount = clientPeople?.people.filter((p) => p.phone?.trim()).length ?? 0;
  const iAmAssigned = assignedIds.has(session.user.id);

  return (
    <div className="space-y-6">
      <ClientWorkspacesHeader
        current="workspaces"
        canManage
        info={
          <PageInfoButton title="Client workspaces">
            <p>Each client company has its own workspace. Assign your people to it so they can work on its projects and tasks.</p>
            <p>
              Open a workspace from here, or switch from the menu at the top of the sidebar — one sign-in, no extra passwords. The client can see who
              is assigned but can&apos;t remove them.
            </p>
            <p>
              Managers see every client workspace; account managers see the ones they manage. Both can add and remove staff, add checklists and save
              the client&apos;s phone numbers. Only admins add managers and account managers, or link a workspace to a client.
            </p>
          </PageInfoButton>
        }
      />
      {!switchingAvailable() && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Assignments are saved, but switching into client workspaces starts once workspace addresses are turned on.
        </p>
      )}
      <div className="grid items-start gap-6 md:grid-cols-[16rem_minmax(0,1fr)]">
        <WorkspaceListNav
          workspaces={workspaces.map((ws) => ({
            id: ws.id,
            slug: ws.slug,
            name: ws.name,
            status: ws.status,
            assignedCount: ws.assignedCount,
            noPhone: ws.kind === "TASKS" && ws.phoneCount === 0,
          }))}
          selectedId={selected.id}
        />
        <div className="min-w-0 space-y-6">
          <Card className="min-w-0">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="text-lg">{selected.name}</CardTitle>
                <p className="text-sm text-muted-foreground">
                  {selected.kind === "TASKS" ? "Tasks workspace" : "Full workspace"} · {active.length} assigned
                  {clientPeople && ` · ${phoneCount} of ${clientPeople.people.length} ${clientPeople.people.length === 1 ? "person has" : "people have"} a phone number`}
                </p>
                {ourClients && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Our client:</span>
                    <LinkClientSelect key={selected.id} orgId={selected.id} value={selected.linkedClientId} clients={ourClients} />
                    {selected.linkedClientId && (
                      <Link href={`/clients/${selected.linkedClientId}`} className="text-primary hover:underline">
                        Open client
                      </Link>
                    )}
                  </div>
                )}
              </div>
              {switchingAvailable() &&
                (iAmAssigned ? (
                  <OpenInWorkspace slug={selected.slug} path="/work" className="w-auto rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                    Open workspace
                  </OpenInWorkspace>
                ) : (
                  <span className="text-xs text-muted-foreground">Assign yourself below to open it.</span>
                ))}
            </CardHeader>
            {clientPeople && phoneCount === 0 && (
              <CardContent>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                  <span className="flex items-center gap-2">
                    <PhoneOff className="size-4 shrink-0" aria-hidden />
                    {clientPeople.people.length === 0
                      ? `${selected.name} has nobody of their own yet, so there's no one to text.`
                      : `Nobody at ${selected.name} has a phone number yet, so they can't get the evening text.`}
                  </span>
                  {clientPeople.people.length > 0 && (
                    <Button size="sm" variant="outline" nativeButton={false} render={<a href="#people" />}>
                      Add phone numbers
                    </Button>
                  )}
                </div>
              </CardContent>
            )}
          </Card>
          {clientPeople && (
            <Card id="people" className="min-w-0 scroll-mt-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Phone className="size-4 text-muted-foreground" aria-hidden /> People &amp; phone numbers
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {selected.name}&apos;s own people: their mobile numbers and the evening text update. Sign someone up only after they&apos;ve agreed to
                  get texts.
                </p>
              </CardHeader>
              <CardContent>
                <ClientTextSignups key={selected.id} orgId={selected.id} people={clientPeople.people} dailyTextOn={clientPeople.dailyTextOn} />
              </CardContent>
            </Card>
          )}
          <Card className="min-w-0">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Our team there</CardTitle>
                <p className="text-sm text-muted-foreground">Who from our side works in {selected.name}&apos;s workspace.</p>
              </div>
              <AssignStaffDialog
                orgId={selected.id}
                workspaceName={selected.name}
                canAddManagers={isAdmin}
                staff={staff.filter((s) => !assignedIds.has(s.id))}
              />
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role there</TableHead>
                    <TableHead>Since</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {active.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="font-medium">{a.name}</TableCell>
                      <TableCell>{a.email}</TableCell>
                      <TableCell>
                        {a.role === "MANAGER" ? "Manager" : "Staff"}
                        {a.canAssign && (
                          <Badge variant="secondary" className="ml-2">
                            Account manager
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>{formatDate(a.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        {(isAdmin || (!a.canAssign && a.role === "STAFF")) && (
                          <RemoveAssignmentButton assignmentId={a.id} name={a.name} workspaceName={selected.name} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {active.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                        Nobody is assigned yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              {ended.length > 0 && (
                <p className="mt-4 text-xs text-muted-foreground">
                  Previously assigned: {ended.map((a) => `${a.name} (until ${a.endedAt ? formatDate(a.endedAt) : "—"})`).join(", ")}
                </p>
              )}
            </CardContent>
          </Card>
          {checklists && (
            <Card className="min-w-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Service checklists</CardTitle>
                  <p className="text-sm text-muted-foreground">The checklists in {selected.name}&apos;s workspace and how far along each is. The client sees them too.</p>
                </div>
                <AddChecklistDialog orgId={selected.id} workspaceName={selected.name} />
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {checklists.checklists.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No checklists yet. Add one to show the client their progress.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Checklist</TableHead>
                        <TableHead>Progress</TableHead>
                        <TableHead>Overdue</TableHead>
                        <TableHead>Last completed</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {checklists.checklists.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium">
                            <Link className="hover:underline" href={`/client-workspaces/${selected.slug}/checklists/${c.id}`}>
                              {c.name}
                            </Link>
                            {c.status !== "ACTIVE" && (
                              <Badge variant="outline" className="ml-2">
                                {c.status === "DONE" ? "Done" : "On hold"}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            <span className="flex items-center gap-2">
                              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
                                <span className="block h-full rounded-full bg-teal-600" style={{ width: `${c.pct}%` }} />
                              </span>
                              {c.done} of {c.total}
                            </span>
                          </TableCell>
                          <TableCell className={c.overdue ? "font-semibold text-destructive tabular-nums" : "text-muted-foreground tabular-nums"}>
                            {c.overdue ? `${c.overdue} overdue` : "None"}
                          </TableCell>
                          <TableCell className="text-sm">
                            {c.lastCompleted ? `${formatDay(c.lastCompleted.day)}${c.lastCompleted.by ? ` · ${c.lastCompleted.by}` : ""}` : <span className="text-muted-foreground">Nothing yet</span>}
                          </TableCell>
                          <TableCell className="text-right">
                            {c.removable ? (
                              <RemoveChecklistButton orgId={selected.id} projectId={c.id} name={c.name} workspaceName={selected.name} />
                            ) : (
                              <span className="text-xs text-muted-foreground" title="Work has started, so it stays. Set it to On hold or Done instead.">
                                Started
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          )}
          {eveningTexts && (
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Evening texts sent</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Each evening text that went out to {selected.name}&apos;s people, newest first, with who got each one. Shows the last 60.
                </p>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Day</TableHead>
                      <TableHead>Sent</TableHead>
                      <TableHead>Text</TableHead>
                      <TableHead>Recipients</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {eveningTexts.map((t) => (
                      <TableRow key={t.day} className="align-top">
                        <TableCell className="whitespace-nowrap font-medium">{formatDay(t.day)}</TableCell>
                        <TableCell className="whitespace-nowrap">{formatTime(t.sentAt, evening?.timeZone ?? null)}</TableCell>
                        <TableCell className="max-w-md whitespace-normal text-sm">
                          {t.note || <span className="text-muted-foreground">The day&apos;s headline (no note written)</span>}
                        </TableCell>
                        <TableCell className="whitespace-normal text-sm">
                          {t.recipients.length === 0 ? (
                            <span className="text-muted-foreground">Nobody signed up</span>
                          ) : (
                            <ul className="space-y-0.5">
                              {t.recipients.map((r, i) => (
                                <li key={i}>
                                  {r.name ?? "Removed person"} <span className="text-muted-foreground">{r.toNumber}</span>{" "}
                                  {r.ok ? (
                                    <Badge variant="secondary">Sent</Badge>
                                  ) : (
                                    <Badge variant="destructive" title={r.error ?? undefined}>
                                      Failed
                                    </Badge>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {eveningTexts.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                          No evening texts have gone out yet.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
