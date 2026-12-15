import { redirect } from "next/navigation";
import { Loader2 } from "lucide-react";
import { getHostOrg } from "@/lib/tenant";
import { MOBILE_BLOCKED_MESSAGE } from "@/lib/login-device";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SwitchEnterForm } from "@/components/workspaces/switch-enter-form";

// Where the workspace switcher lands (src/lib/workspace-switch.ts): a loader
// while the form submits itself. A POST, so nothing that merely fetches the
// URL can use the link. A used or expired link isn't a dead end — the action
// (enterSwitchedWorkspace) sends the person on in, or home for a fresh one.
export default async function SwitchEnterPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string; next?: string }> }) {
  const { token, error, next } = await searchParams;
  const org = await getHostOrg();

  if (error === "mobile") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>{org?.name ?? "This workspace"}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">{MOBILE_BLOCKED_MESSAGE}</CardContent>
        </Card>
      </div>
    );
  }
  // An old ?error= address, or no link at all: just the workspace (the proxy signs them in if needed).
  if (error || !token) redirect("/");

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-muted p-4 text-sm text-muted-foreground">
      <Loader2 className="size-6 animate-spin" aria-hidden />
      <p role="status">Opening {org?.name ?? "the workspace"}…</p>
      <SwitchEnterForm token={token} next={next} />
    </div>
  );
}
