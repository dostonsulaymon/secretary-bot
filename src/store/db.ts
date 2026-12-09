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
`);
