import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { getHostOrg } from "@/lib/tenant";
import { orgAppUrl } from "@/lib/tenant-host";
import { notificationPath } from "@/lib/notifications";

// A notification's link (src/lib/notifications.ts#notificationLink): marks it
// read for the person opening it, then goes on to what it's about. Behind the
// normal sign-in, so a signed-out click from an email lands on the login page
// and comes back here. Someone else's (or a deleted) notification just goes home.
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const org = await getHostOrg();
  if (!org) return NextResponse.redirect(new URL("/login", request.url));
  const base = orgAppUrl(org.slug);
  let session;
  try {
    session = await requireSession();
  } catch (error) {
    // Signed in to another workspace: sign in here.
    if (error instanceof UnauthorizedError) return NextResponse.redirect(`${base}/login`);
    throw error;
  }
  const notification = await db.notification.findFirst({
    where: { id, userId: session.user.id },
    select: { entityType: true, entityId: true, read: true },
  });
  if (!notification) return NextResponse.redirect(`${base}/`);
  if (!notification.read) await db.notification.update({ where: { id }, data: { read: true } });
  return NextResponse.redirect(`${base}${notificationPath(notification.entityType, notification.entityId)}`);
}
