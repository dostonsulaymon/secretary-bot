// Replays saved conversations through the real production prompt and model, and checks
// each reply against regex rules. Run after any prompt or model change:
//   npx ts-node scripts/eval.ts [-n 2]
// Spends real API calls (cases × n). Reads the DB but writes nothing except token counts.
import "dotenv/config";
import { readFileSync } from "fs";
import { join } from "path";

interface Case {
  name: string;
  history: Array<[string, string]>;
  message: string;
  must?: string[];
  mustNot?: string[];
}

(async () => {
  const { composeSystemPrompt } = await import("../src/handlers/business");
  const { generateReply } = await import("../src/ai");
  const nIdx = process.argv.indexOf("-n");
  const n = nIdx > 0 ? Number(process.argv[nIdx + 1]) || 1 : 2;
  const { cases } = JSON.parse(readFileSync(join(__dirname, "..", "evals", "cases.json"), "utf8")) as { cases: Case[] };

  let failed = 0;
  for (const [i, c] of cases.entries()) {
    const chatId = 900_000_000 + i; // unsaved, never-seen chat
    const system = composeSystemPrompt(chatId, undefined, { newChat: c.history.length === 0 });
    const history = c.history.flatMap(([them, me]) => [
      { role: "user" as const, content: them },
      { role: "model" as const, content: me },
    ]);
    for (let k = 0; k < n; k++) {
      const reply = await generateReply(system, history, c.message);
      const problems = [
        ...(c.must ?? []).filter((r) => !new RegExp(r, "iu").test(reply)).map((r) => `missing /${r}/`),
        ...[...(c.mustNot ?? []), "<\\/?[a-z_]{1,20}>"].filter((r) => new RegExp(r, "iu").test(reply)).map((r) => `has /${r}/`),
      ];
      if (problems.length) failed++;
      console.log(`${problems.length ? "FAIL" : "PASS"}  ${c.name}\n      → ${reply.replace(/\n/g, " ⏎ ")}${problems.length ? `\n      ✗ ${problems.join(", ")}` : ""}`);
    }
  }
  console.log(`\n${cases.length * n - failed}/${cases.length * n} passed`);
  process.exit(failed ? 1 : 0);
})();
