import { db } from "./db";

/**
 * Conversation store, persisted in SQLite so a restart doesn't wipe every chat's context.
 * Keyed by `${business_connection_id}:${chat_id}`.
 * Roles use Gemini's convention: "user" (incoming) and "model" (our reply).
 */

export type Role = "user" | "model";

export interface Message {
  role: Role;
  content: string;
}

// The model sees the last 20 message *pairs*; anything older lives on only in the
// per-contact summary (see profile/memory.ts).
export const MAX_MESSAGES = 40;

const selectRecent = db.prepare(
  "SELECT role, content, ts FROM (SELECT id, role, content, ts FROM messages WHERE key = ? ORDER BY id DESC LIMIT ?) ORDER BY id",
);

// Without times the model can't tell three minutes from three weeks: "see you tomorrow"
// from last month reads as current. Incoming turns after a long pause get a date stamp.
const GAP_MS = 3 * 3_600_000;
const stampFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: process.env.OWNER_TIMEZONE?.trim() || "Asia/Tashkent",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const insert = db.prepare("INSERT INTO messages (key, role, content, ts) VALUES (?, ?, ?, ?)");

export function sessionKey(businessConnectionId: string, chatId: number): string {
  return `${businessConnectionId}:${chatId}`;
}

export function getHistory(key: string): Message[] {
  const rows = selectRecent.all(key, MAX_MESSAGES) as unknown as Array<Message & { ts: number }>;
  // History handed to the model must start with a user turn.
  while (rows[0]?.role === "model") rows.shift();
  rows.forEach((r, i) => {
    // The first turn has no neighbour: stamp it if it is itself old.
    const prevTs = rows[i - 1]?.ts ?? Date.now();
    if (r.role === "user" && Math.abs(prevTs - r.ts) > GAP_MS) r.content = `(${stampFmt.format(new Date(r.ts))})\n${r.content}`;
  });
  // Single rows (the owner writing twice, a contact writing during a takeover) leave
  // same-role neighbours; providers want strict alternation, so merge them.
  const merged: Message[] = [];
  for (const r of rows) {
    const prev = merged[merged.length - 1];
    if (prev?.role === r.role) prev.content += `\n${r.content}`;
    else merged.push({ role: r.role, content: r.content });
  }
  return merged;
}

/** Store one message on its own — what the owner wrote by hand, or what a contact wrote to him. */
export function addMessage(key: string, role: Role, content: string): void {
  insert.run(key, role, content, Date.now());
}

/** Store one incoming text and our reply together, so history never holds half a pair. */
export function addExchange(key: string, incoming: string, reply: string): void {
  const now = Date.now();
  db.exec("BEGIN");
  try {
    insert.run(key, "user", incoming, now);
    insert.run(key, "model", reply, now);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
