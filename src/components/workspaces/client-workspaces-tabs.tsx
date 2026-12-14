import Link from "next/link";
import type { ReactNode } from "react";

export type ClientWorkspacesTab = "workspaces" | "progress" | "mine";

/**
 * The one way into client workspaces: a shared heading and tabs over the
 * workspaces themselves (who's assigned, people and phone numbers,
 * checklists), their checklist progress, and my own tasks in them. Managers
 * and account managers see all three; everyone else only their tasks.
 */
export function ClientWorkspacesHeader({
  current,
  canManage,
  info,
  children,
}: {
  current: ClientWorkspacesTab;
  /** Managers and account managers: the Workspaces and Progress tabs. */
  canManage: boolean;
  /** The page's info button, beside the heading. */
  info?: ReactNode;
  /** What this tab is, under the tabs. */
  children?: ReactNode;
}) {
  const tabs: { key: ClientWorkspacesTab; label: string; href: string }[] = [
    ...(canManage
      ? [
          { key: "workspaces" as const, label: "Workspaces", href: "/client-workspaces" },
          { key: "progress" as const, label: "Progress", href: "/client-workspaces/progress" },
        ]
      : []),
    { key: "mine", label: "My tasks", href: "/client-work" },
  ];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Client workspaces</h1>
        {info}
      </div>
      {tabs.length > 1 && (
        <nav className="flex gap-1 border-b" aria-label="Client workspaces sections">
          {tabs.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              aria-current={t.key === current ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                t.key === current ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      )}
      {children && <p className="text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}
