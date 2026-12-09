import { kvGet, kvSet } from "../store/db";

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

// ─── "Busy until…" status (/busy) ────────────────────────────────────────────
// A real reason ("filming until 6") beats a vague "I'll get back to you". Ends by itself.


interface Busy {
  what: string;
  until: number;
}

/** "/busy filming until 18:00" → busy until the next 18:00 (owner-local); no time → 3 hours. */
export function setBusy(text: string): Busy {
  const m = text.match(/(?:^|\s)(?:until|till|to|до)\s*(\d{1,2})(?:[:.](\d{2}))?|(\d{1,2})(?:[:.](\d{2}))?\s*(?:gacha|ga qadar)/i);
  let until = Date.now() + 3 * 3_600_000;
  if (m) {
    const h = Number(m[1] ?? m[3]);
    const min = Number(m[2] ?? m[4] ?? 0);
    if (h <= 23 && min <= 59) {
      let diff = h * 60 + min - minutesNow();
      if (diff <= 0) diff += 24 * 60;
      until = Date.now() + diff * 60_000;
    }
  }
  const what = text.replace(m?.[0] ?? "", "").replace(/\s+/g, " ").trim() || "busy";
  const busy = { what, until };
  kvSet("busy", JSON.stringify(busy));
  return busy;
}

export function clearBusy(): void {
  kvSet("busy", "");
}

export function currentBusy(): Busy | undefined {
  const raw = kvGet("busy");
  if (!raw) return undefined;
  const b = JSON.parse(raw) as Busy;
  return b.until > Date.now() ? b : undefined;
}

export function localTimeLabel(t: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: OWNER_TIMEZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(t));
}

export function busyContext(): string {
  const b = currentBusy();
  if (!b) return "";
  return (
    `Right now you are busy: ${b.what} (until about ${localTimeLabel(b.until)}). If they want something now, say so naturally ` +
    `in their language and when you'll be free — don't invent any other reason, and don't promise more than that.`
  );
}
