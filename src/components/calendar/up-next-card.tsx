import Link from "next/link";
import { CalendarRange, Video } from "lucide-react";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { CalendarItem } from "@/lib/calendar-shared";

// "Up next" on the home page (docs/calendar-plan.md, Phase 3): the rest of
// today from the calendar, with a Join button for meetings. Sits alongside
// the dashboard's other cards; replaces nothing.

const LAYER_DOT: Record<CalendarItem["layer"], string> = {
  events: "bg-pink-500",
  tasks: "bg-blue-500",
  work: "bg-violet-500",
  meetings: "bg-emerald-500",
  deadlines: "bg-red-500",
  visits: "bg-cyan-500",
  invoices: "bg-amber-500",
};

function time(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function UpNextCard({
  next,
  moreTimed,
  dueToday,
  timeZone,
  now,
}: {
  next: CalendarItem[];
  moreTimed: number;
  dueToday: CalendarItem[];
  timeZone: string;
  now: Date;
}) {
  const empty = next.length === 0 && dueToday.length === 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Up next</CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" render={<Link href="/calendar" />} nativeButton={false}>
            <CalendarRange /> Calendar
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {empty && <p className="text-sm text-muted-foreground">Nothing else on your calendar today.</p>}
        {next.length > 0 && (
          <ul className="divide-y">
            {next.map((item) => {
              const live = Date.parse(item.start) <= now.getTime();
              return (
                <li key={item.id} className="flex items-center gap-3 py-2 text-sm first:pt-0 last:pb-0">
                  <span className="w-[4.5rem] shrink-0 tabular-nums text-muted-foreground">{live ? "Now" : time(item.start, timeZone)}</span>
                  <span className={`size-2 shrink-0 rounded-full ${LAYER_DOT[item.layer]}`} aria-hidden />
                  <Link href={item.layer === "events" ? "/calendar" : item.href} className="min-w-0 flex-1 truncate font-medium hover:underline">
                    {item.title}
                    {item.context && <span className="font-normal text-muted-foreground"> · {item.context}</span>}
                  </Link>
                  {item.joinUrl && (
                    <Button size="xs" render={<a href={item.joinUrl} target="_blank" rel="noopener noreferrer" />} nativeButton={false}>
                      <Video /> Join
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {moreTimed > 0 && <p className="text-xs text-muted-foreground">+{moreTimed} more later today</p>}
        {dueToday.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Due today</p>
            <ul className="space-y-1">
              {dueToday.slice(0, 4).map((item) => (
                <li key={item.id} className="flex items-center gap-2 text-sm">
                  <span className={`size-2 shrink-0 rounded-full ${LAYER_DOT[item.layer]}`} aria-hidden />
                  <Link href={item.layer === "events" ? "/calendar" : item.href} className="truncate hover:underline">
                    {item.title}
                  </Link>
                </li>
              ))}
              {dueToday.length > 4 && <li className="text-xs text-muted-foreground">+{dueToday.length - 4} more</li>}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
