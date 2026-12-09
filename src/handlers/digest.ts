import { Bot } from "grammy";
import { generateJson } from "../ai";
import { readDay, localDay, type ActivityEntry } from "../store/activity";
import { OWNER_TIMEZONE } from "../profile/schedule";
import { kvGet, kvSet } from "../store/db";
import { buildNudges, markNudged } from "./followups";

/**
 * Nightly digest: once a day at DIGEST_HOUR (owner's timezone), DM the owner a
 * summary of what the secretary handled today — volume, people, failures,
 * takeovers, and any commitments the bot made under their name.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);

const DIGEST_ENABLED = (process.env.DIGEST_ENABLED ?? "true").toLowerCase() !== "false";

function parseDigestHour(): number {
  const raw = Number(process.env.DIGEST_HOUR ?? 21);
  if (!Number.isInteger(raw) || raw < 0 || raw > 23) return 21;
  return raw;
}
const DIGEST_HOUR = parseDigestHour();

/** Pull commitments/promises out of today's outbound messages. */
const EXTRACT_PROMPT = `You are given today's message log from an AI secretary that has been replying on the Telegram account of its owner.
Identify any COMMITMENTS the secretary made on the owner's behalf (prices quoted, appointments or bookings agreed, promises to call, deliver, or do something), and anything the OWNER should personally follow up on.
Return ONLY JSON: { "commitments": ["..."], "followups": ["..."] }
Empty arrays if there are none. Quote specifics exactly as they were sent.`;

function currentLocalHour(): number {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: OWNER_TIMEZONE,
    hour: "2-digit",
    hour12: false,
  }).format(new Date());
  return Number(formatted) || 0;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: OWNER_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Models sometimes answer "none" or an object where a list was asked for. */
function asList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
}

interface Extraction {
  commitments?: string[];
  followups?: string[];
}

async function extractObligations(entries: ActivityEntry[]): Promise<Extraction | null> {
  const outbound = entries.filter((e) => e.dir === "out");
  if (!outbound.length) return null;
  const log = outbound
    .map((e) => {
      const who = e.username ? `@${e.username}` : `id ${e.chatId}`;
      const t = timeFmt.format(new Date(e.ts)); // owner-local, not UTC
      return `[${t}] to ${who}: ${e.text.slice(0, 300)}`;
    })
    .join("\n");
  try {
    const raw = await generateJson(
      EXTRACT_PROMPT,
      `Today's outbound log:\n${log}`,
    );
    const parsed = JSON.parse(
      raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim(),
    ) as Extraction;
    return parsed;
  } catch (err) {
    console.error("Digest obligation extraction failed:", err);
    return null;
  }
}

export async function sendDailyReport(bot: Bot): Promise<void> {
  if (!Number.isFinite(OWNER_USER_ID)) return;

  const day = localDay();
  const entries = readDay(day);
  const nudges = await buildNudges();
  if (!entries.length && !nudges.length) return; // quiet day, nothing pending — no spam

  const chats = new Set(entries.map((e) => e.chatId));
  const people = [
    ...new Set(entries.map((e) => (e.username ? `@${e.username}` : null)).filter(Boolean)),
] as string[];
  const fails = entries.filter((e) => e.dir === "fail").length;
  const takeovers = entries.filter((e) => e.dir === "takeover").length;

  const extraction = entries.length ? await extractObligations(entries) : null;
  const commitments = asList(extraction?.commitments);
  const followups = asList(extraction?.followups);

  const lines = [
    `📊 Secretary report — ${day} (${OWNER_TIMEZONE})`,
    entries.length
      ? `• ${chats.size} chat(s) · ${entries.filter((e) => e.dir === "in").length} in / ${entries.filter((e) => e.dir === "out").length} out`
      : "• Quiet day.",
    people.length ? `• People: ${people.slice(0, 8).join(", ")}${people.length > 8 ? ` +${people.length - 8} more` : ""}` : null,
    fails ? `• ⚠️ ${fails} failed reply(ies)` : null,
    takeovers ? `• 🙋 You took over ${takeovers} time(s)` : null,
    commitments.length ? `• 💬 Commitments made:\n${commitments.map((c) => `   - ${c}`).join("\n")}` : null,
    followups.length ? `• 🔔 Worth following up:\n${followups.map((c) => `   - ${c}`).join("\n")}` : null,
    nudges.length
      ? `• 📨 Waiting on a reply (send these yourself — the bot can't write after 24h of silence):\n${nudges.map((n) => `   - ${n.line}`).join("\n")}`
      : null,
  ].filter(Boolean);

  try {
    await bot.api.sendMessage(OWNER_USER_ID, lines.join("\n"));
    markNudged(nudges);
  } catch (err) {
    console.error("Failed to deliver daily digest:", err);
  }
}

/** Check once a minute; fire the digest when the owner's local hour matches. */
export function startDailyDigest(bot: Bot): void {
  if (!DIGEST_ENABLED) return;
  const timer = setInterval(() => {
    const day = localDay();
    // Persisted, so a restart during DIGEST_HOUR can't send the digest twice.
    if (currentLocalHour() === DIGEST_HOUR && kvGet("digest_last_day") !== day) {
      kvSet("digest_last_day", day); // set first so a slow report can't double-fire
      // Detached and outside grammY's error boundary: an unhandled rejection here
      // would kill the process (and pm2 would restart it into the same failure).
      sendDailyReport(bot).catch((err) => console.error("Daily digest failed:", err));
    }
  }, 60_000);
  timer.unref?.(); // never keep the process alive just for this
}
