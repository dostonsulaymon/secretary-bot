import { loadJsonFile, writeJsonAtomic } from "./files";

/**
 * Remembers which managed chats we've already talked to, so a first message can be
 * greeted as new. Persisted to known_chats.json (gitignored; created on first write)
 * so restarts don't re-greet everyone.
 */

interface KnownChatsFile {
  chats?: string[];
}


function load(): Set<string> {
  // No example file for this one: absent → empty set; corrupt → refuse to start.
  return new Set(loadJsonFile<KnownChatsFile>("known_chats", {}).chats ?? []);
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
  writeJsonAtomic("known_chats", { chats: [...known] });
}
