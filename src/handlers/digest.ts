import { Bot } from "grammy";
import { generateJson } from "../ai";
import { readDay, localDay, type ActivityEntry } from "../store/activity";
import { OWNER_TIMEZONE } from "../profile/schedule";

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
      const t = new Date(e.ts).toISOString().slice(11, 16);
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
  if (!entries.length) return; // quiet day — no spam

  const chats = new Set(entries.map((e) => e.chatId));
  const people = [
    ...new Set(entries.map((e) => (e.username ? `@${e.username}` : null)).filter(Boolean)),
] as string[];
  const fails = entries.filter((e) => e.dir === "fail").length;
  const takeovers = entries.filter((e) => e.dir === "takeover").length;

  const extraction = await extractObligations(entries);

  const lines = [
    `📊 Secretary report — ${day} (${OWNER_TIMEZONE})`,
    `• ${chats.size} chat(s) · ${entries.filter((e) => e.dir === "in").length} in / ${entries.filter((e) => e.dir === "out").length} out`,
    people.length ? `• People: ${people.slice(0, 8).join(", ")}${people.length > 8 ? ` +${people.length - 8} more` : ""}` : null,
    fails ? `• ⚠️ ${fails} failed reply(ies)` : null,
    takeovers ? `• 🙋 You took over ${takeovers} time(s)` : null,
    extraction?.commitments?.length
      ? `• 💬 Commitments made:\n${extraction.commitments.map((c) => `   - ${c}`).join("\n")}`
      : null,
    extraction?.followups?.length
      ? `• 🔔 Worth following up:\n${extraction.followups.map((c) => `   - ${c}`).join("\n")}`
      : null,
  ].filter(Boolean);

  try {
    await bot.api.sendMessage(OWNER_USER_ID, lines.join("\n"));
  } catch (err) {
    console.error("Failed to deliver daily digest:", err);
  }
}

/** Check once a minute; fire the digest when the owner's local hour matches. */
export function startDailyDigest(bot: Bot): void {
  if (!DIGEST_ENABLED) return;
  let lastFiredDay: string | null = null;
  const timer = setInterval(() => {
    const day = localDay();
    if (currentLocalHour() === DIGEST_HOUR && lastFiredDay !== day) {
      lastFiredDay = day; // set first so a slow report can't double-fire
      void sendDailyReport(bot);
    }
  }, 60_000);
  timer.unref?.(); // never keep the process alive just for this
}
