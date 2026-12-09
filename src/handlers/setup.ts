import type { Context } from "grammy";
import { addFact, addFaq } from "../profile/facts";
import { addVoiceExamples } from "../profile/voice";
import { kvGet, kvSet } from "../store/db";

/**
 * /setup: a short DM interview that fills what the bot needs most and the owner never got
 * round to typing — facts about his work, answers to the questions everyone asks, and real
 * examples of how he texts (written into voice.json, read live). One question at a time;
 * /skip skips one, /stop ends it. Progress lives in kv so a restart doesn't lose it.
 */

type Step =
  | { kind: "fact"; ask: string; prefix: string }
  | { kind: "faq"; ask: string; q: string }
  | { kind: "voice"; incoming: string; who: string };

const STEPS: Step[] = [
  { kind: "fact", ask: "What do you do for work? A line or two on the services you offer.", prefix: "My work" },
  { kind: "fact", ask: "What do you NOT do or not take on? (so I never agree to it)", prefix: "I don't do" },
  { kind: "faq", ask: "When someone asks your price, what should I tell them? A range, or how you usually answer.", q: "How much does it cost? / Narxi qancha? / Сколько стоит?" },
  { kind: "faq", ask: "How long does a typical project take?", q: "How long will it take? / Qancha vaqt ketadi? / Сколько по времени?" },
  { kind: "fact", ask: "Which links do people ask you for (site, portfolio, channel, booking page)? Paste them with a word on each.", prefix: "Links people ask for" },
  { kind: "fact", ask: "Where are you based, and when do you usually work?", prefix: "Location and hours" },
  { kind: "fact", ask: "Anything else people often ask that I should know? (/skip if nothing)", prefix: "Also" },
  { kind: "voice", incoming: "salom, qalaysiz?", who: "a friend" },
  { kind: "voice", incoming: "Assalomu alaykum, xizmatlaringiz haqida bilmoqchi edim", who: "a stranger asking about your work" },
  { kind: "voice", incoming: "Здравствуйте! Сколько стоят ваши услуги?", who: "a Russian-speaking client" },
  { kind: "voice", incoming: "bro ertaga bo'shmisan?", who: "a close friend" },
  { kind: "voice", incoming: "Sizni bir tanishim tavsiya qildi, bir narsa so'rasam maylimi?", who: "someone a friend sent to you" },
  { kind: "voice", incoming: "rahmat katta, yordam berganingiz uchun", who: "someone you helped" },
];

const KEY = "setup:step";

function prompt(i: number): string {
  const step = STEPS[i]!;
  const head = `(${i + 1}/${STEPS.length}) `;
  if (step.kind === "voice") {
    return `${head}How would you answer ${step.who}, exactly as you'd type it?\n\n«${step.incoming}»`;
  }
  return head + step.ask;
}

export async function startSetup(ctx: Context): Promise<void> {
  kvSet(KEY, "0");
  await ctx.reply(
    `Let's teach me how you work and how you text — ${STEPS.length} quick questions. ` +
      "Answer in whatever language you like. /skip skips one, /stop ends it (what's answered stays).\n\n" +
      prompt(0),
  );
}

/** Called for every owner DM before the admin parser. True if the message was a setup answer. */
export async function consumeSetupAnswer(ctx: Context, text: string): Promise<boolean> {
  const raw = kvGet(KEY);
  if (raw === undefined || raw === "") return false;
  const i = Number(raw);
  const step = STEPS[i];
  if (!step) {
    kvSet(KEY, "");
    return false;
  }
  const t = text.trim();
  if (t === "/stop") {
    kvSet(KEY, "");
    await ctx.reply("Stopped. Everything you answered is saved — /setup starts again any time.");
    return true;
  }
  // Any other command leaves the interview paused and runs as usual.
  if (t.startsWith("/") && t !== "/skip") return false;

  if (t !== "/skip") {
    if (step.kind === "fact") addFact(`${step.prefix}: ${t}`);
    else if (step.kind === "faq") addFaq(step.q, t);
    else addVoiceExamples([{ incoming: step.incoming, reply: t }]);
  }

  const next = i + 1;
  if (next >= STEPS.length) {
    kvSet(KEY, "");
    await ctx.reply("✅ Done — I'll use all of this from the next reply on. Add more any time in plain words, or run /setup again.");
    return true;
  }
  kvSet(KEY, String(next));
  await ctx.reply(prompt(next));
  return true;
}
