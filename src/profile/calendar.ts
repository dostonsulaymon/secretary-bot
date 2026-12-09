import ical, { type VEvent } from "node-ical";
import { OWNER_TIMEZONE } from "./schedule";

/**
 * Real availability instead of guesses. Reads the owner's calendar from its secret iCal
 * address (Google Calendar → Settings → your calendar → "Secret address in iCal format"),
 * which is read-only and needs no OAuth. Refreshed in the background; the prompt reads
 * the cached busy blocks synchronously.
 *
 * By default only busy/free reaches the model — event titles stay private unless
 * CALENDAR_SHOW_TITLES=true.
 */

const ICS_URL = process.env.CALENDAR_ICS_URL ?? "";
const SHOW_TITLES = (process.env.CALENDAR_SHOW_TITLES ?? "false").toLowerCase() === "true";
const DAYS = 3;
const REFRESH_MS = 10 * 60_000;

interface Block {
  start: Date;
  end: Date;
  allDay: boolean;
  title: string;
}

let blocks: Block[] = [];
let lastOk = 0;

const dayFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: OWNER_TIMEZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: OWNER_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

async function refresh(): Promise<void> {
  try {
    const res = await fetch(ICS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = ical.sync.parseICS(await res.text());
    const from = new Date();
    const to = new Date(from.getTime() + DAYS * 24 * 60 * 60_000);

    const next: Block[] = [];
    for (const item of Object.values(data)) {
      if (!item || item.type !== "VEVENT") continue;
      const ev = item as VEvent;
      if (ev.transparency === "TRANSPARENT" || ev.status === "CANCELLED") continue;
      for (const inst of ical.expandRecurringEvent(ev, { from, to, expandOngoing: true })) {
        const title = typeof inst.summary === "string" ? inst.summary : "";
        next.push({ start: new Date(inst.start), end: new Date(inst.end), allDay: inst.isFullDay, title });
      }
    }
    blocks = next.sort((a, b) => a.start.getTime() - b.start.getTime());
    lastOk = Date.now();
  } catch (err) {
    console.warn(`Calendar refresh failed: ${(err as Error).message}`);
  }
}

export function startCalendarSync(): void {
  if (!ICS_URL) return;
  void refresh();
  setInterval(() => void refresh(), REFRESH_MS).unref();
}

/** Prompt block with the next few days' busy times, or "" if no calendar / stale data. */
export function calendarContext(): string {
  // Better to say nothing than to answer from a calendar that stopped syncing hours ago.
  if (!ICS_URL || Date.now() - lastOk > 3 * REFRESH_MS) return "";

  const byDay = new Map<string, string[]>();
  const now = Date.now();
  for (let d = 0; d < DAYS; d++) byDay.set(dayFmt.format(new Date(now + d * 86_400_000)), []);
  for (const b of blocks) {
    if (b.end.getTime() <= now) continue;
    // A block belongs to every owner-local day it overlaps, not just the day it started —
    // otherwise a trip that began yesterday leaves today looking free.
    const from = Math.max(b.start.getTime(), now);
    const days: string[] = [];
    for (let t = from; t < b.end.getTime(); t += 3_600_000) {
      const d = dayFmt.format(new Date(t));
      if (days.at(-1) !== d) days.push(d);
    }
    const lastHour = dayFmt.format(new Date(b.end.getTime() - 1));
    if (days.at(-1) !== lastHour) days.push(lastHour);

    days.forEach((day, i) => {
      const first = i === 0 && b.start.getTime() >= now;
      const last = i === days.length - 1;
      let label: string;
      if (b.allDay || (!first && !last)) label = "all day";
      else if (first && last) label = `${timeFmt.format(b.start)}–${timeFmt.format(b.end)}`;
      else if (first) label = `from ${timeFmt.format(b.start)}`;
      else label = `until ${timeFmt.format(b.end)}`;
      byDay.get(day)?.push(SHOW_TITLES && b.title ? `${label} (${b.title})` : label);
    });
  }
  const lines = [...byDay].map(([day, busy]) => `${day}: ${busy.length ? `busy ${busy.join(", ")}` : "nothing booked"}`);

  return (
    `Your real calendar for the next ${DAYS} days (${OWNER_TIMEZONE}). Anything not listed is free:\n` +
    lines.join("\n") +
    "\nUse this to answer availability honestly and suggest free times." +
    (SHOW_TITLES ? "" : " Never say what the busy blocks are — just that you're busy then.")
  );
}
