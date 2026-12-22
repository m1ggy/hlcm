import Link from "next/link";

export type ReportsTab = "services" | "weekly";

const TABS: { key: ReportsTab; label: string; href: string }[] = [
  { key: "services", label: "Services & clients", href: "/reports" },
  { key: "weekly", label: "Client weekly reports", href: "/reports/weekly" },
];

/** The Reports page's sections (docs/client-weekly-report-plan.md, Phase 3). */
/** `showWeekly`: the weekly reports tab (developers only for now); with just one tab there's no tab bar. */
export function ReportsTabs({ current, showWeekly = true }: { current: ReportsTab; showWeekly?: boolean }) {
  if (!showWeekly) return null;
  return (
    <nav className="flex gap-1 border-b" aria-label="Reports sections">
      {TABS.map((t) => (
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
  );
}
