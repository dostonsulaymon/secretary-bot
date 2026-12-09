import { db } from "./db";

/** What we remember about a business connection, persisted so a restart keeps its rights. */
export interface ConnectionInfo {
  id: string;
  userChatId: number;
  canReply: boolean;
  isEnabled: boolean;
}

interface Row {
  id: string;
  user_chat_id: number;
  can_reply: number;
  is_enabled: number;
}

const upsert = db.prepare(`
  INSERT INTO connections (id, user_chat_id, can_reply, is_enabled, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET
    user_chat_id = excluded.user_chat_id,
    can_reply    = excluded.can_reply,
    is_enabled   = excluded.is_enabled,
    updated_at   = excluded.updated_at
`);
const selectOne = db.prepare("SELECT id, user_chat_id, can_reply, is_enabled FROM connections WHERE id = ?");
const selectEnabled = db.prepare(
  "SELECT id, user_chat_id, can_reply, is_enabled FROM connections WHERE is_enabled = 1",
);

function fromRow(r: Row): ConnectionInfo {
  return { id: r.id, userChatId: r.user_chat_id, canReply: !!r.can_reply, isEnabled: !!r.is_enabled };
}

export function saveConnection(c: ConnectionInfo): void {
  upsert.run(c.id, c.userChatId, c.canReply ? 1 : 0, c.isEnabled ? 1 : 0, Date.now());
}

export function getConnection(id: string): ConnectionInfo | undefined {
  const row = selectOne.get(id) as unknown as Row | undefined;
  return row ? fromRow(row) : undefined;
}

export function enabledConnections(): ConnectionInfo[] {
  return (selectEnabled.all() as unknown as Row[]).map(fromRow);
}
