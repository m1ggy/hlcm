import { notFound } from "next/navigation";
import { blockCaregiverRoute } from "@/lib/rbac";
import { calendarActor } from "@/lib/calendar-session";
import { calendarItems, calendarPeople, canViewOthers, layersFor, resolvePerson } from "@/lib/calendar";
import { CALENDAR_VIEWS, isDay, viewRange, zonedToday, type CalendarView } from "@/lib/calendar-dates";
import { CalendarApp } from "@/components/calendar/calendar-app";

// docs/calendar-plan.md, Phase 1: a read-only calendar of everything the CRM
// already has a date for. The view, day and person live in the address
// (?view=week&date=2026-12-02&person=me), so Back and shared links work;
// layer toggles are a per-browser preference handled on the client.
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string; person?: string }>;
}) {
  await blockCaregiverRoute();
  const actor = await calendarActor();
  const layers = layersFor(actor);
  if (layers.length === 0) notFound();

  const params = await searchParams;
  const today = zonedToday(actor.timeZone);
  const view: CalendarView = (CALENDAR_VIEWS as readonly string[]).includes(params.view ?? "") ? (params.view as CalendarView) : "week";
  const date = isDay(params.date) ? params.date : today;
  const person = resolvePerson(actor, params.person);
  const { from, to } = viewRange(view, date);

  const [items, people] = await Promise.all([calendarItems(actor, { from, to, person, layers }), calendarPeople(actor)]);

  return (
    <CalendarApp
      view={view}
      date={date}
      today={today}
      timeZone={actor.timeZone}
      layers={layers}
      items={items}
      person={person}
      people={people.filter((p) => p.id !== actor.userId)}
      canViewOthers={canViewOthers(actor.role)}
    />
  );
}
