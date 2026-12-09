import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { kvGet, kvSet } from "../store/db";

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

function load(): Resource[] {
  const path = join(process.cwd(), "resources.json");
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { resources?: Resource[] };
    return (parsed.resources ?? []).filter((r) => r?.title && r?.url);
  } catch (err) {
    throw new Error(`resources.json exists but is not valid JSON (${(err as Error).message}). Fix it, then restart.`);
  }
}

const resources = load();

export function resourcesContext(): string {
  if (!resources.length) return "Never share a link unless it is in your facts above.";
  return (
    "Links you may share when they genuinely help — only these, copied exactly; never any other link, never make one up:\n" +
    resources.map((r) => `- ${r.title}${r.topic ? ` (${r.topic})` : ""}: ${r.url}`).join("\n")
  );
}

const URL_RE = /(?:https?:\/\/|www\.|t\.me\/)[^\s<>"')]+/gi;
const normUrl = (u: string) =>
  u.toLowerCase().replace(/[.,!?;:]+$/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

/** Links in the draft that came from neither the contact, the facts, nor resources.json. */
export function inventedLinks(incoming: string, draft: string, facts: string): string[] {
  const known = new Set(
    [...(incoming.match(URL_RE) ?? []), ...(facts.match(URL_RE) ?? []), ...resources.map((r) => r.url)].map(normUrl),
  );
  return (draft.match(URL_RE) ?? []).filter((u) => !known.has(normUrl(u)));
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Record which chat link (and so which video) a new chat came from, by its pre-filled text. */
export function noteSource(chatId: number, text: string): void {
  if (kvGet(`source:${chatId}`)) return;
  const hit = resources.find((r) => r.prefill && norm(text).includes(norm(r.prefill)));
  if (hit) kvSet(`source:${chatId}`, hit.title);
}

export function chatSource(chatId: number): string | undefined {
  return kvGet(`source:${chatId}`);
}
