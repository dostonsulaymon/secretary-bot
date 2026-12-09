import { readFileSync, writeFileSync } from "fs";
import { join } from "path";

/**
 * Remembers which managed chats we've already talked to, so a first message can be
 * greeted as new. Persisted to known_chats.json (gitignored; created on first write)
 * so restarts don't re-greet everyone.
 */

interface KnownChatsFile {
  chats?: string[];
}

const PATH = join(process.cwd(), "known_chats.json");

function load(): Set<string> {
  try {
    const raw = readFileSync(PATH, "utf8");
    const file = JSON.parse(raw) as KnownChatsFile;
    return new Set(file.chats ?? []);
  } catch {
    return new Set();
  }
}

const known = load();

export function isNewChat(key: string): boolean {
  return !known.has(key);
}

export function markChatKnown(key: string): void {
  if (known.has(key)) return;
  known.add(key);
  persist();
}

function persist(): void {
  writeFileSync(PATH, JSON.stringify({ chats: [...known] }, null, 2) + "\n", "utf8");
}
