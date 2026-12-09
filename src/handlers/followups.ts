import { generateReply } from "../ai";
import { getContactMode } from "../profile/contacts";
import { chatInfo, chatLabel, db, kvGet, kvSet } from "../store/db";
import { getHistory } from "../store/sessions";
import { composeSystemPrompt } from "./business";

/**
 * Follow-up nudges for the nightly digest: chats where we (the bot or the owner) wrote
 * last and the other person has been silent for FOLLOWUP_DAYS. Each gets a suggested
 * nudge for the OWNER to send by hand — Telegram only lets a business bot write within
 * 24h of the contact's last message, and unsolicited automated messages risk spam limits.
 * Each silence is suggested once (kv `nudge:<key>` remembers the message id).
 */

export const FOLLOWUP_ENABLED = process.env.FOLLOWUP_ENABLED?.trim().toLowerCase() !== "false";
const FOLLOWUP_DAYS = Math.max(1, Number(process.env.FOLLOWUP_DAYS) || 3);
const MAX_AGE_DAYS = 14; // older silences are probably over, not pending
const MAX_PER_DIGEST = 5;
const DAY_MS = 86_400_000;

const lastWords = db.prepare(`
  SELECT m.key, m.id, m.ts FROM messages m
  WHERE m.id = (SELECT MAX(id) FROM messages WHERE key = m.key)
    AND m.role = 'model' AND m.ts < ? AND m.ts > ?
  ORDER BY m.ts DESC
`);

const NUDGE_INSTRUCTION = `(Not from them: they haven't answered your last message for a few days. If the conversation simply ended — thanks, goodbye, nothing left open — output exactly [[NONE]]. Only if something is genuinely pending (a question to them, an offer, a plan to meet, work to agree) write the short, natural follow-up you'd send now, in the language of the conversation — one or two lines, no guilt-tripping, no "just checking in" cliché. Message only.)`;
const NONE = "[[NONE]]";

export interface Nudge {
  key: string;
  lastId: number;
  line: string;
}

export async function buildNudges(now = Date.now()): Promise<Nudge[]> {
  if (!FOLLOWUP_ENABLED) return [];
  const rows = lastWords.all(now - FOLLOWUP_DAYS * DAY_MS, now - MAX_AGE_DAYS * DAY_MS) as unknown as Array<{ key: string; id: number; ts: number }>;
  const out: Nudge[] = [];
  // Possible clients first: those silences cost money.
  const isLead = (key: string) => Boolean(db.prepare("SELECT 1 FROM leads WHERE key = ?").get(key));
  rows.sort((a, b) => Number(isLead(b.key)) - Number(isLead(a.key)));
  for (const r of rows) {
    if (out.length >= MAX_PER_DIGEST) break;
    if (Number(kvGet(`nudge:${r.key}`)) === r.id) continue;
    const chatId = Number(r.key.slice(r.key.lastIndexOf(":") + 1));
    const username = chatInfo(chatId)?.username;
    if (getContactMode(chatId, username) === "off") continue;
    try {
      const raw = await generateReply(composeSystemPrompt(chatId, username, { key: r.key }), getHistory(r.key), NUDGE_INSTRUCTION);
      // The owner copies this by hand: no control tokens in it.
      const draft = raw.includes(NONE) ? "" : raw.replace(/\[\[[A-Za-z]+[^\]]*\]\]/g, " ").replace(/\s+/g, " ").trim();
      if (!draft) {
        kvSet(`nudge:${r.key}`, String(r.id)); // nothing pending — don't ask again for this silence
        continue;
      }
      const days = Math.floor((now - r.ts) / DAY_MS);
      out.push({ key: r.key, lastId: r.id, line: `${chatLabel(chatId)} — silent ${days} days. You could send:\n   “${draft}”` });
    } catch (err) {
      console.warn(`Nudge draft failed for ${r.key}: ${(err as Error).message}`);
    }
  }
  return out;
}

/** Call once the digest carrying these nudges was delivered. */
export function markNudged(nudges: Nudge[]): void {
  for (const n of nudges) kvSet(`nudge:${n.key}`, String(n.lastId));
}
