import ical, { type VEvent } from "node-ical";
import { OWNER_TIMEZONE } from "./schedule";
import { kvPrefix } from "../store/db";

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
const DAYS = 3; // days shown to the model
const SLOT_DAYS = 14; // days synced and searched for free meeting slots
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
    const to = new Date(from.getTime() + SLOT_DAYS * 24 * 60 * 60_000);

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

// ── Free slots for meeting offers ────────────────────────────────────────────
// WORK_HOURS="10:00-19:00" and WORK_DAYS="1-5" (ISO weekdays, 1 = Monday), owner-local.
const [WORK_FROM, WORK_TO] = (() => {
  const m = (process.env.WORK_HOURS ?? "10:00-19:00").match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  return m ? [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] : [600, 1140];
})();
const WORK_DAYS = (() => {
  const raw = process.env.WORK_DAYS ?? "1-5";
  const days = new Set<number>();
  for (const part of raw.split(",")) {
    const [a, b] = part.split("-").map(Number);
    if (a === undefined || !Number.isInteger(a)) continue;
    for (let d = a; d <= (Number.isInteger(b) ? b! : a); d++) days.add(d);
  }
  return days.size ? days : new Set([1, 2, 3, 4, 5]);
})();
const MIN_LEAD_MS = 2 * 3_600_000; // never offer anything sooner than 2 hours from now

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: OWNER_TIMEZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  weekday: "short",
  hour12: false,
});

export function localParts(t: number): { y: number; mo: number; d: number; wd: number } {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday!) + 1;
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), wd };
}

/** Epoch ms for an owner-local wall-clock time. */
export function zoned(y: number, mo: number, d: number, minutes: number): number {
  const guess = Date.UTC(y, mo - 1, d, 0, minutes);
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
  return guess - (asUtc - guess);
}

/** True when the calendar is configured and fresh enough to offer times from. */
export function canOfferSlots(): boolean {
  return Boolean(ICS_URL) && Date.now() - lastOk <= 3 * REFRESH_MS;
}

// A slot a contact picked (or the owner confirmed) is taken from that moment, not only
// once the owner adds it to his calendar by hand — otherwise two people get the same hour.
// A pick nobody confirmed stops holding the slot after a day.
const MEETING_MS = (Number(process.env.MEETING_MINUTES) || 60) * 60_000;

function bookedBlocks(exceptChatId?: number): Array<{ s: number; e: number }> {
  const out: Array<{ s: number; e: number }> = [];
  for (const { k, v } of kvPrefix("booking:")) {
    if (exceptChatId !== undefined && k === `booking:${exceptChatId}`) continue;
    try {
      const b = JSON.parse(v) as { t: number; status: string; at?: number };
      const live = b.status === "confirmed" || (b.status === "picked" && Date.now() - (b.at ?? Date.now()) < 86_400_000);
      if (live && b.t + MEETING_MS > Date.now()) out.push({ s: b.t, e: b.t + MEETING_MS });
    } catch {
      /* unreadable row: ignore */
    }
  }
  return out;
}

function overlapsBusy(s: number, e: number, exceptChatId?: number): boolean {
  return (
    blocks.some((b) => b.start.getTime() < e && b.end.getTime() > s) ||
    bookedBlocks(exceptChatId).some((b) => b.s < e && b.e > s)
  );
}

/** Up to `n` free starts in working hours over the synced days, spread across days. */
export function freeSlots(n = 3, durationMin = 60, now = Date.now()): Date[] {
  if (!canOfferSlots()) return [];
  const isFree = (s: number) => !overlapsBusy(s, s + durationMin * 60_000);
  const perDay: number[][] = [];
  for (let day = 0; day < SLOT_DAYS; day++) {
    const { y, mo, d, wd } = localParts(now + day * 86_400_000);
    if (!WORK_DAYS.has(wd)) continue;
    const free: number[] = [];
    for (let m = WORK_FROM; m + durationMin <= WORK_TO; m += 60) {
      const s = zoned(y, mo, d, m);
      if (s >= now + MIN_LEAD_MS && isFree(s)) free.push(s);
    }
    if (free.length) perDay.push(free);
  }
  // First free slot of each day, then later ones (≥3h apart) until we have n.
  const picked = perDay.map((f) => f[0]!);
  for (const f of perDay) for (const s of f) if (picked.length < n && picked.every((p) => Math.abs(p - s) >= 3 * 3_600_000)) picked.push(s);
  return picked.sort((a, b) => a - b).slice(0, n).map((t) => new Date(t));
}

const slotFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: OWNER_TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "12.12 15:00" — numeric, so it reads the same in Uzbek, Russian and English. */
export function slotLabel(t: Date): string {
  const p = Object.fromEntries(slotFmt.formatToParts(t).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month} ${p.hour}:${p.minute}`;
}

/** Is this start still free (re-checked when the contact taps a slot)? */
export function slotStillFree(t: Date, durationMin = 60, chatId?: number): boolean {
  const s = t.getTime();
  return s > Date.now() && !overlapsBusy(s, s + durationMin * 60_000, chatId);
}
