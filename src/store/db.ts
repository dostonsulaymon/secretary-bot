import { mkdirSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";

/**
 * One SQLite file for everything that must survive a restart: chat history,
 * business connections and per-contact memory summaries. Node's built-in
 * `node:sqlite` (Node 22+), so there is no native dependency to compile.
 * Resolved against process.cwd() like the JSON state files.
 *
 * Rows are append-only by design: history is read as a window, never trimmed.
 */

const DIR = join(process.cwd(), "data");
mkdirSync(DIR, { recursive: true });

export const db = new DatabaseSync(process.env.DB_PATH ?? join(DIR, "secretary.db"));

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS messages (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    key     TEXT    NOT NULL,
    role    TEXT    NOT NULL CHECK (role IN ('user', 'model')),
    content TEXT    NOT NULL,
    ts      INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_key_id ON messages (key, id);

  CREATE TABLE IF NOT EXISTS connections (
    id           TEXT PRIMARY KEY,
    user_chat_id INTEGER NOT NULL,
    can_reply    INTEGER NOT NULL,
    is_enabled   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS summaries (
    key        TEXT PRIMARY KEY,
    summary    TEXT    NOT NULL,
    upto_id    INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- Replies held for the owner's approval (approve-before-send).
  CREATE TABLE IF NOT EXISTS drafts (
    id         TEXT PRIMARY KEY,
    chat_key   TEXT    NOT NULL,
    label      TEXT    NOT NULL,
    incoming   TEXT    NOT NULL,
    reply      TEXT    NOT NULL,
    reason     TEXT    NOT NULL,
    started_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    delivery   TEXT    NOT NULL,
    status     TEXT    NOT NULL CHECK (status IN ('pending', 'sent', 'skipped', 'superseded', 'stale', 'expired'))
  );
  CREATE INDEX IF NOT EXISTS drafts_chat_status ON drafts (chat_key, status);

  -- Small key/value state that must survive restarts (e.g. last digest day).
  CREATE TABLE IF NOT EXISTS kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
  );

  -- Exchanges where the owner answered a contact by hand: candidate voice examples.
  CREATE TABLE IF NOT EXISTS learned_examples (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id  INTEGER NOT NULL,
    username TEXT,
    them     TEXT    NOT NULL,
    me       TEXT    NOT NULL,
    status   TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'offered', 'saved', 'skipped')),
    ts       INTEGER NOT NULL
  );

  -- Things the owner said he would do, kept until done (status changes, rows stay).
  CREATE TABLE IF NOT EXISTS promises (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_key   TEXT    NOT NULL,
    chat_id    INTEGER NOT NULL,
    what       TEXT    NOT NULL,
    due_at     INTEGER,
    has_time   INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    status     TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped')),
    listed     INTEGER NOT NULL DEFAULT 0,
    pinged     INTEGER NOT NULL DEFAULT 0,
    closed_at  INTEGER
  );
  CREATE INDEX IF NOT EXISTS promises_status ON promises (status, chat_key);

  -- Tasks the owner hands over for one chat ("find out his budget"). Never deleted.
  CREATE TABLE IF NOT EXISTS tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_key   TEXT    NOT NULL,
    chat_id    INTEGER NOT NULL,
    goal       TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status     TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled', 'expired')),
    result     TEXT,
    closed_at  INTEGER
  );
  CREATE INDEX IF NOT EXISTS tasks_status ON tasks (status, chat_key);
`);

// Columns added after the first release: ALTER is a no-op error once they exist.
for (const ddl of [
  "ALTER TABLE drafts ADD COLUMN original_reply TEXT", // the model's draft, kept when the owner rewrites it
  "ALTER TABLE drafts ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0", // watchdog reminders sent
  "ALTER TABLE drafts ADD COLUMN notified INTEGER NOT NULL DEFAULT 0", // the owner DM actually arrived
  "ALTER TABLE drafts ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0", // rings through quiet hours
  "ALTER TABLE promises ADD COLUMN remind_at INTEGER", // "Tomorrow" moves the reminder, never what was promised
]) {
  try {
    db.exec(ddl);
  } catch {
    // column already there
  }
}

const getKv = db.prepare("SELECT v FROM kv WHERE k = ?");
const putKv = db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v");

export function kvGet(k: string): string | undefined {
  return (getKv.get(k) as { v: string } | undefined)?.v;
}

export function kvSet(k: string, v: string): void {
  putKv.run(k, v);
}

const kvByPrefix = db.prepare("SELECT k, v FROM kv WHERE k >= ? AND k < ?");

export function kvPrefix(prefix: string): Array<{ k: string; v: string }> {
  return kvByPrefix.all(prefix, prefix + "\uffff") as Array<{ k: string; v: string }>;
}

export interface ChatInfo {
  chatId: number;
  bizConnId: string;
  username?: string;
  name?: string;
}

/** Who a business chat belongs to — kept so the owner can refer to people by @username. */
export function rememberChat(info: ChatInfo): void {
  kvSet(`chat:${info.chatId}`, JSON.stringify(info));
  if (info.username) kvSet(`user:${info.username.toLowerCase()}`, String(info.chatId));
}

export function chatInfo(chatId: number): ChatInfo | undefined {
  const raw = kvGet(`chat:${chatId}`);
  return raw ? (JSON.parse(raw) as ChatInfo) : undefined;
}

/** "@ali" or a numeric id → the chat we last saw it in. */
export function findChat(ref: string): ChatInfo | undefined {
  const t = ref.trim().replace(/^@/, "");
  const id = /^\d+$/.test(t) ? t : kvGet(`user:${t.toLowerCase()}`);
  return id ? chatInfo(Number(id)) : undefined;
}

export function chatLabel(chatId: number): string {
  const c = chatInfo(chatId);
  return c?.username ? `@${c.username}` : c?.name ?? `chat ${chatId}`;
}
