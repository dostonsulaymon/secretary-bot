import { Bot } from "grammy";
import { generateJson } from "../ai";
import { readDay, localDay, type ActivityEntry } from "../store/activity";
import { promiseSummary } from "./promises";
import { OWNER_TIMEZONE } from "../profile/schedule";
import { kvGet, kvSet } from "../store/db";
import { buildNudges, markNudged } from "./followups";
import { isSavedContact } from "../profile/contacts";
import { chatSource } from "../profile/resources";
import { waitingSummary } from "./business";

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

// Once a week (Sunday's digest): what people outside contacts.json kept asking — free topic
// research for videos and the channel — and which chat links brought new chats.
const QUESTIONS_PROMPT = `You are given a week of messages that strangers (not saved contacts) sent to a creator who makes Uzbek videos about AI and runs a free Claude course.
Group them into the most common QUESTIONS or topics they asked about — the kind that could become a video or a post. Ignore greetings and small talk.
Return ONLY JSON: { "questions": [ { "topic": "short topic in English", "count": <number of messages>, "example": "one real message, verbatim, max 120 chars" } ] }
At most 5, most frequent first. Empty array if nothing qualifies.`;

const weekdayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: OWNER_TIMEZONE, weekday: "short" });

async function weeklyBlock(): Promise<string | null> {
  const week = Array.from({ length: 7 }, (_, i) => readDay(localDay(new Date(Date.now() - i * 86_400_000)))).flat();
  const strangers = week.filter((e) => e.dir === "in" && !isSavedContact(e.chatId, e.username));
  const lines: string[] = [];

  const sources = new Map<string, number>();
  for (const id of new Set(strangers.map((e) => e.chatId))) {
    const s = chatSource(id);
    if (s) sources.set(s, (sources.get(s) ?? 0) + 1);
  }
  if (sources.size) lines.push(`• 🔗 New chats by link: ${[...sources].map(([s, n]) => `${s} ${n}`).join(", ")}`);

  if (strangers.length >= 3) {
    try {
      const raw = await generateJson(QUESTIONS_PROMPT, strangers.slice(-200).map((e) => `- ${e.text.slice(0, 200)}`).join("\n"));
      const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()) as {
        questions?: Array<{ topic?: unknown; count?: unknown; example?: unknown }>;
      };
      const qs = (Array.isArray(parsed.questions) ? parsed.questions : []).filter((q) => typeof q.topic === "string");
      if (qs.length)
        lines.push(
          `• ❓ What strangers asked this week:\n${qs
            .slice(0, 5)
            .map((q) => `   - ${q.topic} (${Number(q.count) || 1})${typeof q.example === "string" ? ` — «${q.example}»` : ""}`)
            .join("\n")}`,
        );
    } catch (err) {
      console.error("Weekly questions extraction failed:", err);
    }
  }
  return lines.length ? lines.join("\n") : null;
}

export async function sendDailyReport(bot: Bot): Promise<void> {
  if (!Number.isFinite(OWNER_USER_ID)) return;

  const day = localDay();
  // Everything since the last digest (so 21:00–24:00 isn't lost between two reports), or
  // since this morning on the first run.
  const since = Number(kvGet("digest_last_at") ?? 0) || new Date(`${day}T00:00:00`).getTime();
  const entries = [...readDay(localDay(new Date(Date.now() - 86_400_000))), ...readDay(day)].filter(
    (e) => new Date(e.ts).getTime() > since,
  );
  const nudges = await buildNudges();
  const waiting = waitingSummary();
  const weekly = weekdayFmt.format(new Date()) === "Sun" ? await weeklyBlock() : null;
  kvSet("digest_last_at", String(Date.now()));
  if (!entries.length && !nudges.length && !waiting.length && !weekly) return; // quiet day, nothing pending — no spam

  const chats = new Set(entries.map((e) => e.chatId));
  const people = [
    ...new Set(entries.map((e) => (e.username ? `@${e.username}` : null)).filter(Boolean)),
] as string[];
  const fails = entries.filter((e) => e.dir === "fail").length;
  const takeovers = entries.filter((e) => e.dir === "takeover").length;

  const extraction = entries.length ? await extractObligations(entries) : null;
  const commitments = asList(extraction?.commitments);
  const followups = asList(extraction?.followups);

  const held = entries.filter((e) => e.dir === "held").length;
  const skipped = entries.filter((e) => e.dir === "skipped").length;
  const lines = [
    `📊 Secretary report — ${day} (${OWNER_TIMEZONE})`,
    waiting.length ? `• ⏳ Still waiting on you:\n${waiting.map((w) => `   - ${w}`).join("\n")}` : null,
    promiseSummary() ? `• ${promiseSummary()}` : null,
    entries.length
      ? `• ${chats.size} chat(s) · ${entries.filter((e) => e.dir === "in").length} in / ${entries.filter((e) => e.dir === "out").length} out`
      : "• Quiet day.",
    people.length ? `• People: ${people.slice(0, 8).join(", ")}${people.length > 8 ? ` +${people.length - 8} more` : ""}` : null,
    held || skipped ? `• 📝 ${held} held for your OK · 🤐 ${skipped} left unanswered on purpose (thanks/ok)` : null,
    fails ? `• ⚠️ ${fails} failed reply(ies)` : null,
    takeovers ? `• 🙋 You took over ${takeovers} time(s)` : null,
    commitments.length ? `• 💬 Commitments made:\n${commitments.map((c) => `   - ${c}`).join("\n")}` : null,
    followups.length ? `• 🔔 Worth following up:\n${followups.map((c) => `   - ${c}`).join("\n")}` : null,
    nudges.length
      ? `• 📨 Waiting on a reply (send these yourself — the bot can't write after 24h of silence):\n${nudges.map((n) => `   - ${n.line}`).join("\n")}`
      : null,
    weekly,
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
    // ">=" so a bot that was down at DIGEST_HOUR still sends that day's report.
    if (currentLocalHour() >= DIGEST_HOUR && kvGet("digest_last_day") !== day) {
      kvSet("digest_last_day", day); // set first so a slow report can't double-fire
      // Detached and outside grammY's error boundary: an unhandled rejection here
      // would kill the process (and pm2 would restart it into the same failure).
      sendDailyReport(bot).catch((err) => console.error("Daily digest failed:", err));
    }
  }, 60_000);
  timer.unref?.(); // never keep the process alive just for this
}
