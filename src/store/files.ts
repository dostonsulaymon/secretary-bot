import { existsSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";

/**
 * Loads `<name>.json` from the working directory; `fallback` (empty) when it does not
 * exist. The committed `<name>.example.json` is a format sample and is never read: its
 * made-up facts and contacts would go out to real people as the owner's own. A real file
 * that exists but won't parse (a crash mid-write, a typo from a hand edit) stops startup,
 * because starting empty would let the next save overwrite the owner's file.
 */
export function loadJsonFile<T>(name: string, fallback: T): T {
  const real = join(process.cwd(), `${name}.json`);
  if (existsSync(real)) {
    try {
      return JSON.parse(readFileSync(real, "utf8")) as T;
    } catch (err) {
      throw new Error(`${name}.json exists but is not valid JSON (${(err as Error).message}). Fix it, then restart.`);
    }
  }
  return fallback;
}

/** Write-then-rename, so a crash mid-write leaves the old file intact rather than half a file. */
export function writeJsonAtomic(name: string, data: unknown): void {
  const path = join(process.cwd(), `${name}.json`);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmp, path);
}
