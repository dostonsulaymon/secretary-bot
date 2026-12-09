import { existsSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";

/**
 * Loads `<name>.json` from the working directory, falling back to `<name>.example.json`
 * only when the real file does not exist. A real file that exists but won't parse (a
 * crash mid-write, a typo from a hand edit) stops startup: silently loading the example
 * instead would put made-up facts and contacts in front of real people, and the next
 * save would overwrite the owner's file with them.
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
  const example = join(process.cwd(), `${name}.example.json`);
  if (existsSync(example)) return JSON.parse(readFileSync(example, "utf8")) as T;
  return fallback;
}

/** Write-then-rename, so a crash mid-write leaves the old file intact rather than half a file. */
export function writeJsonAtomic(name: string, data: unknown): void {
  const path = join(process.cwd(), `${name}.json`);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmp, path);
}
