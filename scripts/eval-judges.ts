import "dotenv/config";
// Measures two model judgements on the real chat model against evals/judges.json:
//   urgent   — checkRisk()'s `urgent` flag (rings the owner at night)
//   promises — extractPromises(): what the owner newly promised, when it is due, what it closes
// Run from the repo root after touching RISK_PROMPT or PROMISE_PROMPT:
//   npx ts-node scripts/eval-judges.ts [-n 2] [--only urgent|promises|tasks] [--wake] [--filter regex-on-name] [-v]
// Spends real API calls (cases × n). The database is a throwaway file in a fresh temp
// folder, set before anything from src/ is loaded; nothing else is written.
import { AsyncLocalStorage } from "async_hooks";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "eval-judges-")), "eval.db");
process.env.APPROVAL_MODE = "risky"; // "all" / "off" would answer without asking the model

interface UrgentCase {
  name: string;
  urgent: boolean;
  incoming: string;
  draft: string;
  history?: Array<["them" | "me", string]>;
}
type DueAlt = string | null;
interface PromiseCase {
  name: string;
  now?: string;
  open?: Array<{ id: number; what: string }>;
  their: string;
  reply: string;
  new: DueAlt[][];
  done?: number[];
}
interface TaskCase {
  name: string;
  goal: string;
  /** [who, "before" | "after" the task was given, text] */
  conversation: Array<["them" | "me", "before" | "after", string]>;
  done: boolean;
  /** Regex the result must match when done. */
  result?: string;
}
interface Line {
  ok: boolean;
  text: string;
}

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const pct = (a: number, b: number) => (b ? `${a}/${b} (${Math.round((100 * a) / b)}%)` : "n/a");

/** Runs jobs a few at a time and keeps their order. */
async function pool<T>(jobs: Array<() => Promise<T>>, size = 6): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]!();
      }
    }),
  );
  return out;
}

(async () => {
  const ai = await import("../src/ai");
  const { checkRisk, checkUrgent } = await import("../src/handlers/approval");
  // --wake: judge the same cases with checkUrgent(), the message-only check that runs
  // before the night gap and for replies held by a fixed rule.
  const wake = process.argv.includes("--wake");
  const { extractPromises } = await import("../src/handlers/promises");
  const { judgeTask } = await import("../src/handlers/tasks");
  const { zoned } = await import("../src/profile/calendar");
  const { OWNER_TIMEZONE } = await import("../src/profile/schedule");

  // Watch the model calls (count + raw text for failure lines) without changing them.
  const seen = new AsyncLocalStorage<string[]>();
  let calls = 0;
  const realJson = ai.generateJsonStrong;
  (ai as { generateJsonStrong: typeof realJson }).generateJsonStrong = async (system, user) => {
    calls++;
    const raw = await realJson(system, user);
    seen.getStore()?.push(raw.replace(/\s+/g, " "));
    return raw;
  };

  const n = Number(arg("-n")) || 1;
  const verbose = process.argv.includes("-v"); // show the model's output on passes too
  const only = arg("--only");
  const filter = arg("--filter");
  const keep = (c: { name: string }) => !filter || new RegExp(filter, "i").test(c.name);
  const file = JSON.parse(readFileSync(join(__dirname, "..", "evals", "judges.json"), "utf8")) as {
    promiseNow: string;
    urgent: UrgentCase[];
    promises: PromiseCase[];
    tasks: TaskCase[];
  };
  const urgentCases = !only || only === "urgent" ? file.urgent.filter(keep) : [];
  const promiseCases = !only || only === "promises" ? file.promises.filter(keep) : [];
  const taskCases = !only || only === "tasks" ? file.tasks.filter(keep) : [];

  const localMs = (s: string) => {
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!m) throw new Error(`bad local time "${s}"`);
    return zoned(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]) * 60 + Number(m[5]));
  };
  const localFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: OWNER_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const local = (t: number) => {
    const p = Object.fromEntries(localFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };
  const shown = (p: { dueAt: number | null; hasTime: boolean }) =>
    p.dueAt === null ? "null" : p.hasTime ? `${local(p.dueAt).day}T${local(p.dueAt).time}` : local(p.dueAt).day;

  const dueOk = (alts: DueAlt[], got: { dueAt: number | null; hasTime: boolean }) =>
    alts.some((alt) => {
      if (alt === null) return got.dueAt === null;
      const m = alt.match(/^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?(?:T(\*|\d{2}:\d{2})(?:-(\d{2}:\d{2}))?)?$/);
      if (!m) throw new Error(`bad due label "${alt}"`);
      if (got.dueAt === null) return false;
      const { day, time } = local(got.dueAt);
      if (day < m[1]! || day > (m[2] ?? m[1]!)) return false;
      if (m[3] === undefined) return !got.hasTime;
      if (m[3] === "*") return true;
      return got.hasTime && (m[4] ? time >= m[3] && time <= m[4] : time === m[3]);
    });
  /** Every expected promise matched to a different returned one. */
  const duesOk = (want: DueAlt[][], got: Array<{ dueAt: number | null; hasTime: boolean }>): boolean =>
    want.length === 0 || got.some((g, i) => dueOk(want[0]!, g) && duesOk(want.slice(1), got.filter((_, j) => j !== i)));

  // ── urgent ──
  const u = { tp: 0, fp: 0, fn: 0, tn: 0, unjudged: 0 };
  const misses = new Map<string, number>();
  const miss = (name: string) => misses.set(name, (misses.get(name) ?? 0) + 1);

  const urgentJob = (c: UrgentCase) => () =>
    seen.run([], async (): Promise<Line> => {
      const history = (c.history ?? []).map(([who, content]) => ({ role: who === "me" ? ("model" as const) : ("user" as const), content }));
      const v = wake ? { risky: true, ...(await checkUrgent(c.incoming, history)) } : await checkRisk(c.incoming, c.draft, history);
      const raw = seen.getStore()!;
      // No model verdict: a deterministic hold (the case's draft trips it) or a failed call.
      if (!raw.length || /^risk check failed/.test(v.reason)) {
        u.unjudged++;
        miss(c.name);
        return { ok: false, text: `ERROR [urgent]  ${c.name}\n      ✗ the model gave no verdict: ${v.reason}` };
      }
      const got = v.urgent === true;
      u[c.urgent ? (got ? "tp" : "fn") : got ? "fp" : "tn"]++;
      if (got === c.urgent) return { ok: true, text: `PASS  [urgent]  ${c.name}${verbose ? `\n      → ${raw.join(" | ")}` : ""}` };
      miss(c.name);
      return { ok: false, text: `FAIL  [urgent]  ${c.name}\n      ✗ expected urgent=${c.urgent}, model said: ${raw.join(" | ")}\n        incoming: ${c.incoming.replace(/\n/g, " ⏎ ")}` };
    });

  // ── promises ──
  const p = { found: 0, foundOf: 0, noFalse: 0, noFalseOf: 0, due: 0, dueOf: 0, closed: 0, closedOf: 0, errors: 0 };

  const promiseJob = (c: PromiseCase) => () =>
    seen.run([], async (): Promise<Line> => {
      let got: Awaited<ReturnType<typeof extractPromises>>;
      try {
        got = await extractPromises(c.open ?? [], c.their, c.reply, localMs(c.now ?? file.promiseNow));
      } catch (err) {
        p.errors++;
        miss(c.name);
        return { ok: false, text: `ERROR [promise] ${c.name}\n      ✗ ${(err as Error).message} — raw: ${seen.getStore()!.join(" | ")}` };
      }
      const problems: string[] = [];
      if (c.new.length) {
        p.foundOf++;
        if (got.new.length === c.new.length) {
          p.found++;
          p.dueOf++;
          if (duesOk(c.new, got.new)) p.due++;
          else problems.push(`due: expected ${JSON.stringify(c.new)}, got ${got.new.map(shown).join(", ")}`);
        } else problems.push(`expected ${c.new.length} new promise(s), got ${got.new.length}`);
      } else {
        p.noFalseOf++;
        if (got.new.length === 0) p.noFalse++;
        else problems.push(`false promise: ${got.new.map((x) => `"${x.what}"`).join(", ")}`);
      }
      if (c.open) {
        p.closedOf++;
        const want = [...(c.done ?? [])].sort().join(",");
        const have = [...new Set(got.done)].sort().join(",");
        if (want === have) p.closed++;
        else problems.push(`closed: expected [${want}], got [${have}]`);
      }
      if (!problems.length) return { ok: true, text: `PASS  [promise] ${c.name}${verbose ? `\n      → ${seen.getStore()!.join(" | ")}` : ""}` };
      miss(c.name);
      return {
        ok: false,
        text: `FAIL  [promise] ${c.name}\n      ✗ ${problems.join("; ")}\n        model said: ${seen.getStore()!.join(" | ")}\n        reply: ${c.reply.replace(/\n/g, " ⏎ ")}`,
      };
    });

  // ── tasks ──
  const t = { right: 0, of: 0, falseDone: 0, missedDone: 0 };

  const taskJob = (c: TaskCase) => () =>
    seen.run([], async (): Promise<Line> => {
      t.of++;
      try {
        const got = await judgeTask(c.goal, c.conversation.map(([who, when, text]) => ({ from: who === "me" ? ("owner" as const) : ("them" as const), when, text })));
        const resultOk = !c.done || !c.result || new RegExp(c.result, "i").test(got.result);
        if (got.done === c.done && resultOk) {
          t.right++;
          return { ok: true, text: `PASS  [task]    ${c.name}${verbose ? `\n      → ${seen.getStore()!.join(" | ")}` : ""}` };
        }
        if (got.done && !c.done) t.falseDone++;
        if (!got.done && c.done) t.missedDone++;
        miss(c.name);
        return { ok: false, text: `FAIL  [task]    ${c.name}\n      ✗ expected done=${c.done}${c.result ? ` with /${c.result}/` : ""}, model said: ${seen.getStore()!.join(" | ")}` };
      } catch (err) {
        miss(c.name);
        return { ok: false, text: `ERROR [task]    ${c.name}\n      ✗ ${(err as Error).message} — raw: ${seen.getStore()!.join(" | ")}` };
      }
    });

  const jobs: Array<() => Promise<Line>> = [];
  for (let k = 0; k < n; k++) jobs.push(...urgentCases.map(urgentJob), ...promiseCases.map(promiseJob), ...taskCases.map(taskJob));
  const lines = await pool(jobs);
  for (const l of lines) console.log(l.text);

  const failed = lines.filter((l) => !l.ok).length;
  console.log(`\n${lines.length - failed}/${lines.length} passed (${urgentCases.length} urgent + ${promiseCases.length} promise + ${taskCases.length} task cases × ${n})`);
  if (misses.size) console.log(`not passing: ${[...misses].map(([name, k]) => `${name.split(" ")[0]} ${k}/${n}`).join(", ")}`);
  if (urgentCases.length) {
    console.log(
      `urgent    precision ${pct(u.tp, u.tp + u.fp)}   recall ${pct(u.tp, u.tp + u.fn)}   ` +
        `[tp ${u.tp}, fp ${u.fp}, fn ${u.fn}, tn ${u.tn}${u.unjudged ? `, no verdict ${u.unjudged}` : ""}]`,
    );
  }
  if (promiseCases.length) {
    console.log(
      `promises  found the promise ${pct(p.found, p.foundOf)}   no false promise ${pct(p.noFalse, p.noFalseOf)}   ` +
        `due correct ${pct(p.due, p.dueOf)}   closed correctly ${pct(p.closed, p.closedOf)}${p.errors ? `   errors ${p.errors}` : ""}`,
    );
  }
  if (taskCases.length) console.log(`tasks     judged right ${pct(t.right, t.of)}   [said done too early ${t.falseDone}, missed a finished one ${t.missedDone}]`);
  console.log(`model calls: ${calls}`);
  process.exit(failed ? 1 : 0);
})();
