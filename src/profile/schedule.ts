/**
 * Schedule awareness: quiet hours in the owner's timezone.
 * QUIET_HOURS="23:00-08:00" (local time, may wrap midnight). Unset/invalid = disabled.
 */

export const OWNER_TIMEZONE = process.env.OWNER_TIMEZONE ?? "Asia/Tashkent";

function parseQuietHours(): readonly [number, number] | null {
  const raw = (process.env.QUIET_HOURS ?? "").trim();
  if (!raw) return null;
  const m = raw.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) {
    console.warn(`QUIET_HOURS "${raw}" is invalid — expected "HH:MM-HH:MM". Quiet hours disabled.`);
    return null;
  }
  const [, sh, sm, eh, em] = m;
  const start = Number(sh) * 60 + Number(sm);
  const end = Number(eh) * 60 + Number(em);
  if (Number(sh) > 23 || Number(eh) > 23 || Number(sm) > 59 || Number(em) > 59) {
    console.warn(`QUIET_HOURS "${raw}" is out of range. Quiet hours disabled.`);
    return null;
  }
  return [start, end];
}

const QUIET = parseQuietHours();

/** Minutes since midnight, right now, in the owner's timezone. */
function minutesNow(): number {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: OWNER_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date()); // "23:45"
  const [h, m] = formatted.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** True when the owner's local time is inside the configured quiet window. */
export function isQuietHours(): boolean {
  if (!QUIET) return false;
  const [start, end] = QUIET;
  const now = minutesNow();
  // A window like 23:00-08:00 wraps midnight; a same-day window like 13:00-15:00 does not.
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

/**
 * Prompt directive while it's late: a real person is asleep — acknowledge briefly,
 * promise nothing, let it wait until morning.
 */
export function quietHoursContext(): string {
  if (!isQuietHours()) return "";
  return [
    "It is late at night for you right now (outside your usual waking hours).",
    "Keep any reply VERY short — one line: acknowledge what they sent and say you'll get back to them properly tomorrow.",
    "Do NOT make plans, promises, bookings, price quotes, or decisions while it's this late.",
    "Match their language and stay warm, but do not start a real conversation.",
  ].join(" ");
}
