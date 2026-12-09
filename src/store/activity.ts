import { appendFileSync, mkdirSync, readFileSync } from "fs";
import { join } from "path";
import { OWNER_TIMEZONE } from "../profile/schedule";

/**
 * Append-only activity log for the nightly digest.
 * One JSONL file per owner-local day under data/ (gitignored), e.g.:
 *   data/activity-2026-08-21.jsonl
 */

export type ActivityDir = "in" | "out" | "fail" | "takeover" | "held" | "skipped";

export interface ActivityEntry {
  ts: string; // ISO timestamp
  dir: ActivityDir;
  chatId: number;
  username?: string;
  text: string;
}

const MAX_TEXT = 400;
const DATA_DIR = join(process.cwd(), "data");

/** Owner-local calendar date as YYYY-MM-DD. */
export function localDay(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: OWNER_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dayPath(day: string): string {
  return join(DATA_DIR, `activity-${day}.jsonl`);
}

function safeLine(entry: ActivityEntry): string {
  return (
    JSON.stringify({ ...entry, text: entry.text.slice(0, MAX_TEXT) }) + "\n"
  );
}

export function logActivity(
  dir: ActivityDir,
  chatId: number,
  text: string,
  username?: string,
): void {
  const entry: ActivityEntry = {
    ts: new Date().toISOString(),
    dir,
    chatId,
    ...(username ? { username } : {}),
    text,
  };
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    appendFileSync(dayPath(localDay()), safeLine(entry), "utf8");
  } catch (err) {
    // The digest is a nice-to-have — never let logging break replying.
    console.error("Failed to write activity log:", err);
  }
}

export function readDay(day: string): ActivityEntry[] {
  try {
    const raw = readFileSync(dayPath(day), "utf8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ActivityEntry);
  } catch {
    return [];
  }
}
