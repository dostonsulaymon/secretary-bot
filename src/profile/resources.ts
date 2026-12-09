import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { kvGet, kvSet } from "../store/db";
import { writeJsonAtomic } from "../store/files";

/**
 * Links the bot may share (videos, the course, the channel), from resources.json.
 * Deliberately no *.example.json fallback: a placeholder link must never reach a real person.
 * The template is resources.sample.json — copy it and fill in real links.
 */
export interface Resource {
  title: string;
  url: string;
  topic?: string;
  /** Pre-filled first message of a Telegram Business chat link that points at this resource. */
  prefill?: string;
}

const PATH = join(process.cwd(), "resources.json");
let cached: { mtime: number; list: Resource[] } | undefined;

/** Re-read when the file changes, so /link and hand edits apply without a restart. */
function load(): Resource[] {
  if (!existsSync(PATH)) return [];
  const mtime = statSync(PATH).mtimeMs;
  if (cached?.mtime === mtime) return cached.list;
  try {
    const parsed = JSON.parse(readFileSync(PATH, "utf8")) as { resources?: Resource[] };
    cached = { mtime, list: (parsed.resources ?? []).filter((r) => r?.title && r?.url) };
    return cached.list;
  } catch (err) {
    throw new Error(`resources.json exists but is not valid JSON (${(err as Error).message}). Fix it, then restart.`);
  }
}

export function listResources(): Resource[] {
  return load();
}

/** Add or update a resource by title (the /link command). */
export function saveResource(r: Resource): void {
  const list = load().filter((x) => x.title.toLowerCase() !== r.title.toLowerCase());
  const raw = existsSync(PATH) ? (JSON.parse(readFileSync(PATH, "utf8")) as Record<string, unknown>) : {};
  writeJsonAtomic("resources", { ...raw, resources: [...list, r] });
  cached = undefined;
}

export function resourcesContext(): string {
  const resources = load();
  if (!resources.length) return "Never share a link unless it is in your facts above.";
  return (
    "Links you may share when they genuinely help — only these, copied exactly; never any other link, never make one up:\n" +
    resources.map((r) => `- ${r.title}${r.topic ? ` (${r.topic})` : ""}: ${r.url}`).join("\n")
  );
}

// Full URLs, bare domains ("doston.uz/kurs", "instagram.com/x") and @handles: any of them,
// invented, sends a person somewhere the owner never chose.
const URL_RE =
  /(?:https?:\/\/|www\.|t\.me\/)[^\s<>"')]+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|uz|ru|me|io|org|net|app|dev|ai|co|tv|link|xyz|online|site|info|pro|tech|store|shop|be|gg|so)\b(?:\/[^\s<>"')]*)?/gi;
const HANDLE_RE = /(?<![\w.@])@[a-z][a-z0-9_]{3,31}\b/gi;
const normUrl = (u: string) =>
  u.toLowerCase().replace(/[.,!?;:]+$/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
// A handle is known if it appears as "@x" or as the last part of a known link (t.me/x, instagram.com/x).
const handlesIn = (text: string) => [
  ...(text.match(HANDLE_RE) ?? []).map((h) => h.slice(1).toLowerCase()),
  ...(text.match(URL_RE) ?? []).map((u) => normUrl(u).split("/").pop() ?? "").filter(Boolean).map((h) => h.replace(/^@/, "")),
];

/** Links and @handles in the draft that came from neither the contact, the facts, nor resources.json. */
export function inventedLinks(incoming: string, draft: string, facts: string): string[] {
  const sources = [incoming, facts, ...load().map((r) => r.url)].join("\n");
  const knownUrls = new Set((sources.match(URL_RE) ?? []).map(normUrl));
  const knownHandles = new Set(handlesIn(sources));
  const links = (draft.match(URL_RE) ?? []).filter((u) => !knownUrls.has(normUrl(u)));
  const handles = (draft.match(HANDLE_RE) ?? []).filter((h) => !knownHandles.has(h.slice(1).toLowerCase()));
  return [...links, ...handles];
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Record which chat link (and so which video) a new chat came from, by its pre-filled text. */
export function noteSource(chatId: number, text: string): void {
  if (kvGet(`source:${chatId}`)) return;
  const hit = load().find((r) => r.prefill && norm(text).includes(norm(r.prefill)));
  if (hit) kvSet(`source:${chatId}`, hit.title);
}

export function chatSource(chatId: number): string | undefined {
  return kvGet(`source:${chatId}`);
}
