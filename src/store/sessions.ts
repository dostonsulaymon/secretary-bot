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
  "SELECT role, content FROM (SELECT id, role, content FROM messages WHERE key = ? ORDER BY id DESC LIMIT ?) ORDER BY id",
);
const insert = db.prepare("INSERT INTO messages (key, role, content, ts) VALUES (?, ?, ?, ?)");

export function sessionKey(businessConnectionId: string, chatId: number): string {
  return `${businessConnectionId}:${chatId}`;
}

export function getHistory(key: string): Message[] {
  const rows = selectRecent.all(key, MAX_MESSAGES) as unknown as Message[];
  // History handed to the model must start with a user turn.
  while (rows[0]?.role === "model") rows.shift();
  return rows;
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
