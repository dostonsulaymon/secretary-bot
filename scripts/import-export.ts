/**
 * Learn the owner's voice from a Telegram Desktop export — for files too big to send to the
 * bot (over 20 MB), or to look before saving.
 *
 * Export in Telegram Desktop: a chat → ⋮ → Export chat history, or Settings → Advanced →
 * Export Telegram data; format "Machine-readable JSON". The file is result.json.
 *
 * Usage (from the repo root — the working directory decides where voice.json and
 * contacts.json are written):
 *   npx ts-node scripts/import-export.ts ~/Downloads/result.json          # preview only
 *   npx ts-node scripts/import-export.ts ~/Downloads/result.json --save   # preview, then write
 *
 * After --save, restart the bot: it reads voice.json live but keeps contacts in memory, and
 * its next contact edit would write contacts.json back without the imported examples.
 */
import "dotenv/config";
import { readFileSync } from "fs";
import {
  currentState,
  formatPreview,
  formatSaved,
  parseExport,
  planImport,
  readExportJson,
  saveImport,
  type ParsedExport,
} from "../src/profile/importExport";

function main(): void {
  const args = process.argv.slice(2);
  const path = args.find((a) => !a.startsWith("--"));
  if (!path) {
    console.error("Usage: npx ts-node scripts/import-export.ts <path/to/result.json> [--save]");
    process.exit(1);
  }

  let parsed: ParsedExport;
  try {
    parsed = parseExport(readExportJson(readFileSync(path, "utf8")), Number(process.env.OWNER_USER_ID));
  } catch (err) {
    console.error(`Can't use ${path}: ${(err as Error).message}`);
    process.exit(1);
  }

  console.log(formatPreview(planImport(parsed, currentState())).join("\n"));

  if (!args.includes("--save")) {
    console.log(`\nNothing was written. Add --save to write voice.json and contacts.json in ${process.cwd()}`);
    return;
  }
  const saved = saveImport(parsed);
  console.log(`\n${formatSaved(saved)}`);
  if (saved.voice.length || saved.contacts.length) console.log(`Written in ${process.cwd()}`);
  if (saved.contacts.length) console.log("Restart the bot now so it loads the new contacts: pm2 restart secretary-bot");
}

main();
