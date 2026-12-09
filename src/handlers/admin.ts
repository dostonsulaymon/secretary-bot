import { Context } from "grammy";
import { generateJson } from "../ai";
import {
  upsertContact,
  deleteContact,
  clearContacts,
  addContactExamples,
  getContactByTarget,
  listContacts,
  normalizeTarget,
  MAX_CONTACT_EXAMPLES,
  type Contact,
  type ContactExample,
} from "../profile/contacts";
import { leadsReport } from "./leads";
import { promisesReport } from "./promises";
import { checkTasks, createTask, tasksReport } from "./tasks";
import { APPROVAL_MODE } from "./approval";
import { tokensToday } from "../ai/anthropic";
import { db, kvGet } from "../store/db";
import { healthProblems } from "../health";
import { startSetup } from "./setup";
import { clearBusy, currentBusy, localTimeLabel, setBusy } from "../profile/schedule";
import { listResources, saveResource } from "../profile/resources";
import { enabledConnections } from "../store/connections";
import { localDay, readDay } from "../store/activity";
import { sendChecklist } from "./checklist";
import {
  addFact,
  addFaq,
  removeKnowledge,
  findKnowledge,
  clearKnowledge,
  listFacts,
  listFaq,
} from "../profile/facts";

/**
 * Owner control panel. When the owner DMs the bot, their message is parsed
 * (via Gemini) into a command over two domains:
 *   - "contact"   → manage who the bot is talking to (tone, gender, rules)
 *   - "knowledge" → manage facts/FAQ the bot may answer from
 * Additive commands (set/add) are confirmed before saving; get/list/delete act immediately.
 */

interface ParsedCommand {
  domain: "contact" | "knowledge" | "checklist" | "all" | "unknown";
  action: "set" | "add" | "get" | "delete" | "list" | "clear" | "unknown";
  // contact
  target?: string | null;
  name?: string | null;
  relationship?: string | null;
  gender?: "male" | "female" | null;
  register?: "sen" | "siz" | null;
  tone?: string | null;
  notes?: string | null;
  mode?: "auto" | "draft" | "off" | null;
  // knowledge
  fact?: string | null;
  faqQuestion?: string | null;
  faqAnswer?: string | null;
  match?: string | null;
  // checklist
  title?: string | null;
  items?: string[] | null;
}

// One pending "save this?" confirmation per owner. commit() runs on "yes" and returns the reply.
interface Pending {
  commit: () => string | Promise<string>;
}
// A confirmation lapses after 10 minutes, so a stray "ok" hours later can never commit a
// forgotten action (including a reset).
const PENDING_TTL_MS = 10 * 60_000;
const pendingMap = new Map<number, Pending & { at: number }>();
const pending = {
  get: (id: number): Pending | undefined => {
    const p = pendingMap.get(id);
    return p && Date.now() - p.at < PENDING_TTL_MS ? p : undefined;
  },
  set: (id: number, p: Pending) => void pendingMap.set(id, { ...p, at: Date.now() }),
  delete: (id: number) => void pendingMap.delete(id),
};

const OWNER_NAME = process.env.OWNER_NAME?.trim() || "The owner";

const PARSER_PROMPT = `You parse the bot owner's instruction for managing their personal secretary bot.
Return ONLY a JSON object with keys:
{ "domain", "action", "target", "name", "relationship", "gender", "register", "tone", "notes", "mode", "fact", "faqQuestion", "faqAnswer", "match", "title", "items" }

- domain: "contact" (managing a person) | "knowledge" (managing facts/FAQ about the owner) | "checklist" (send a checklist to someone) | "all" (both, for a full reset) | "unknown".
- action: "set"/"add" to create or update, "get" to show one, "delete" to remove one, "list" to show all, "clear" to wipe everything in that domain, "unknown" if unclear.

CONTACT fields (domain "contact"):
- target: the person's @username or numeric id; if only a name is given, use the name; else null.
- name: a human name (infer from @username if needed, e.g. "@ali_k" -> "Ali").
- relationship, tone, notes: as described. gender: "male"/"female"/null. register: "sen" when he says he uses sen/ты/familiar with them, "siz" for siz/вы/polite, else null. Unmentioned fields: null.
- mode: "auto" (reply on your own), "draft" (show me every reply first / drafts only / ask me first), "off" (don't reply to them / leave them to me / ignore). Null if not mentioned.

KNOWLEDGE fields (domain "knowledge"):
- fact: a standalone fact about the owner, phrased in third person (e.g. "${OWNER_NAME} doesn't work weekends"). Null if not adding a plain fact.
- faqQuestion + faqAnswer: when the owner says how to answer a specific question. Null otherwise.
- match: text to find when deleting a fact/FAQ (e.g. delete "the fact about weekends" -> match "weekend").

CHECKLIST fields (domain "checklist", action "add"): target = the person; title = a short title in the language the owner used (or a sensible one); items = the list of tasks, each short. Null otherwise.

Examples:
"send @ali a checklist for the logo: brand colors, old logo file, 3 examples he likes" -> {"domain":"checklist","action":"add","target":"@ali","name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"mode":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null,"title":"For the logo","items":["Brand colors","Old logo file","3 examples you like"]}
"treat @ali as my client, formal, he's a he, never quote prices" -> {"domain":"contact","action":"set","target":"@ali","name":"Ali","relationship":"client","gender":"male","tone":"formal, professional","notes":"never quote a price","fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"use siz with @aziz_aka, he's older" -> {"domain":"contact","action":"set","target":"@aziz_aka","name":null,"relationship":null,"gender":"male","register":"siz","tone":null,"notes":"older than you","mode":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"drafts only for @mom" -> {"domain":"contact","action":"set","target":"@mom","name":"Mom","relationship":null,"gender":null,"tone":null,"notes":null,"mode":"draft","fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"don't reply to @boss at all" -> {"domain":"contact","action":"set","target":"@boss","name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"mode":"off","fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"who is @ali" -> {"domain":"contact","action":"get","target":"@ali","name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"list my contacts" -> {"domain":"contact","action":"list","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"add a fact: I don't work weekends" -> {"domain":"knowledge","action":"add","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":"${OWNER_NAME} doesn't work weekends","faqQuestion":null,"faqAnswer":null,"match":null}
"when someone asks for my email, tell them to message me here" -> {"domain":"knowledge","action":"add","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":"what's your email?","faqAnswer":"Tell them to message you here on Telegram.","match":null}
"forget the fact about weekends" -> {"domain":"knowledge","action":"delete","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":"weekend"}
"what do you know about me" -> {"domain":"knowledge","action":"list","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"clear all my facts" -> {"domain":"knowledge","action":"clear","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"clear all my contacts" -> {"domain":"contact","action":"clear","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}
"reset everything" -> {"domain":"all","action":"clear","target":null,"name":null,"relationship":null,"gender":null,"tone":null,"notes":null,"fact":null,"faqQuestion":null,"faqAnswer":null,"match":null}`;

const LEARN_PROMPT = `You are given a real Telegram conversation that the bot owner pasted, plus the contact's @handle.
Infer how the OWNER talks to THIS specific person, so the bot can mimic that relationship.

In the transcript, the participant whose display name matches the contact handle is "them"; the OTHER participant is the owner ("me").
Return ONLY JSON:
{
  "relationship": "short phrase, e.g. close friend / younger brother / client" or null,
  "register": "sen" if the owner addresses them as sen/ты, "siz" if siz/вы, null if you can't tell,
  "tone": "short phrase describing how the owner talks to them, e.g. casual, warm, joking, informal Uzbek, uses emojis" or null,
  "examples": [ { "them": "<their message>", "me": "<owner's reply, verbatim>" }, ... up to ${MAX_CONTACT_EXAMPLES} representative pairs ]
}
Use the owner's ACTUAL words for "me", verbatim. Pick the pairs that best capture the dynamic and voice. If you can't tell, use null / [].`;

interface LearnResult {
  relationship?: string | null;
  register?: string | null;
  tone?: string | null;
  examples?: unknown;
}

function looksLikeTranscript(text: string): boolean {
  const lines = text.trim().split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 4) return false;
  const speakerish = lines.filter((l) => /\S:\s/.test(l)).length;
  return speakerish >= Math.ceil(lines.length * 0.6);
}

function extractAtUsername(text: string): string | null {
  const m = text.match(/@[A-Za-z][A-Za-z0-9_]{2,}/);
  return m ? m[0] : null;
}

// The whole message must be the yes: "ok thanks" or "yes, but…" must not commit a wipe.
function isAffirmative(t: string): boolean {
  return /^(y|yes|yeah|yep|yup|sure|ok|okay|save|do it|confirm|ha|ha'?a|да|давай)[\s.!]*$/i.test(t.trim());
}
function isNegative(t: string): boolean {
  return /^(n|no|nope|cancel|stop|don'?t|nah|bekor|yo'?q|нет|отмена)\b/i.test(t.trim());
}

export const MODE_LABEL = { auto: "🤖 automatic", draft: "📝 drafts only", off: "🚫 off (you answer)" } as const;

function contactCard(key: string, c: Contact): string {
  const lines = [`${key}`, `  Name: ${c.name ?? "—"}`, `  Relationship: ${c.relationship ?? "—"}`];
  if (c.gender) lines.push(`  Gender: ${c.gender}`);
  if (c.register) lines.push(`  Addresses them as: ${c.register}`);
  if (c.tone) lines.push(`  Tone: ${c.tone}`);
  if (c.notes) lines.push(`  Notes: ${c.notes}`);
  if (c.mode) lines.push(`  Replies: ${MODE_LABEL[c.mode]}`);
  return lines.join("\n");
}

function parseJsonLoose(raw: string): ParsedCommand {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  return JSON.parse(cleaned) as ParsedCommand;
}

function ago(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "just now" : m < 120 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function statusText(): string {
  const last = Number(kvGet("last_update") ?? 0);
  const conns = enabledConnections();
  const pending = (db.prepare("SELECT COUNT(*) AS n FROM drafts WHERE status = 'pending'").get() as { n: number }).n;
  const today = readDay(localDay());
  const count = (dir: string) => today.filter((e) => e.dir === dir).length;
  const t = tokensToday();
  return [
    "🩺 Status",
    `• Up ${process.uptime() < 60 ? "under a minute" : ago(process.uptime() * 1000).replace(" ago", "")}; last Telegram update ${last ? ago(Date.now() - last) : "never"}`,
    conns.length
      ? `• Connected: ${conns.map((c) => (c.canReply ? "✅ can reply" : "⚠️ no reply right")).join(", ")}`
      : "• ⚠️ No business connection",
    `• Approval mode: ${APPROVAL_MODE} · drafts waiting on you: ${pending}`,
    `• Today: ${count("in")} in · ${count("out")} sent · ${count("held")} held · ${count("skipped")} left unanswered · ${count("fail")} failed`,
    `• Claude today: ${t.calls} calls, ${t.in.toLocaleString("en")} in / ${t.out.toLocaleString("en")} out tokens`,
    ...healthProblems().map((p) => `• ⚠️ ${p}`),
  ].join("\n");
}

function stripNulls(obj: Record<string, unknown>): Contact {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ) as Contact;
}

export async function handleOwnerMessage(ctx: Context, ownerId: number, text: string): Promise<void> {
  if (/^\/status\b/i.test(text.trim())) {
    await ctx.reply(statusText());
    return;
  }
  if (/^\/leads\b/i.test(text.trim())) {
    await ctx.reply(leadsReport());
    return;
  }
  if (/^\/tasks?\b/i.test(text.trim())) {
    const m = text.trim().match(/^\/task\s+(@?[A-Za-z0-9_]+)\s+([\s\S]{3,})$/i);
    if (m) {
      const made = createTask(m[1]!, m[2]!);
      await ctx.reply(made.text);
      // The answer may already be in the chat.
      if (made.key && made.chatId !== undefined) void checkTasks(ctx.api, made.key, made.chatId);
    } else {
      const r = tasksReport();
      await ctx.reply(r.text, r.kb ? { reply_markup: r.kb } : {});
    }
    return;
  }
  if (/^\/promises\b/i.test(text.trim())) {
    const r = promisesReport();
    await ctx.reply(r.text, r.kb ? { reply_markup: r.kb } : {});
    return;
  }
  if (/^\/setup\b/i.test(text.trim())) {
    await startSetup(ctx);
    return;
  }
  if (/^\/free\b/i.test(text.trim())) {
    clearBusy();
    await ctx.reply("👍 Back to normal — no busy status.");
    return;
  }
  const busy = text.trim().match(/^\/busy\b\s*(.*)$/is);
  if (busy) {
    if (!busy[1]) {
      const b = currentBusy();
      await ctx.reply(b ? `Busy: ${b.what} until ${localTimeLabel(b.until)}. /free ends it.` : 'Usage: /busy filming until 18:00 — replies will say so until then. /free ends it.');
      return;
    }
    const b = setBusy(busy[1]);
    await ctx.reply(`⏳ Got it — replies will say you're busy (${b.what}) until ${localTimeLabel(b.until)}. /free ends it early.`);
    return;
  }
  const link = text.trim().match(/^\/link\b\s*(.*)$/is);
  if (link) {
    await ctx.reply(handleLink(link[1] ?? ""));
    return;
  }
  // Slash commands are handled directly — no need to spend a Gemini call parsing them.
  if (/^\/(start|help|commands)\b/i.test(text.trim())) {
    pending.delete(ownerId);
    await ctx.reply(helpText());
    return;
  }

  // Resolve a pending "save this?" first.
  const p = pending.get(ownerId);
  if (p) {
    if (isAffirmative(text)) {
      pending.delete(ownerId);
      await ctx.reply(await p.commit());
      return;
    }
    if (isNegative(text)) {
      pending.delete(ownerId);
      await ctx.reply("Okay, discarded.");
      return;
    }
    pending.delete(ownerId); // anything else: treat as a new instruction
  }

  // A pasted conversation → learn the relationship from it.
  if (looksLikeTranscript(text)) {
    await handleLearn(ctx, ownerId, text);
    return;
  }

  let cmd: ParsedCommand;
  try {
    cmd = parseJsonLoose(await generateJson(PARSER_PROMPT, text));
  } catch {
    await ctx.reply('Couldn\'t parse that. Try: "treat @ali as my client" or "add a fact: I don\'t work weekends".');
    return;
  }

  if (cmd.domain === "checklist") {
    const items = Array.isArray(cmd.items) ? cmd.items.filter((i): i is string => typeof i === "string" && i.trim() !== "") : [];
    if (!cmd.target || !items.length) {
      await ctx.reply('Tell me who and what, e.g. "send @ali a checklist: brand colors, old logo, examples".');
      return;
    }
    const target = cmd.target;
    const title = cmd.title?.trim() || "Checklist";
    pending.set(ownerId, { commit: () => sendChecklist(ctx.api, target, title, items) });
    await ctx.reply(`Send this to ${target} as you?\n\n☑️ ${title}\n${items.map((i) => `  ◻️ ${i}`).join("\n")}\n\nReply "yes" to send.`);
    return;
  }
  if (cmd.action === "clear") {
    await handleClear(ctx, ownerId, cmd.domain);
    return;
  }
  if (cmd.domain === "knowledge") {
    await handleKnowledge(ctx, ownerId, cmd);
    return;
  }
  if (cmd.domain === "contact") {
    await handleContact(ctx, ownerId, cmd);
    return;
  }
  await ctx.reply(helpText());
}

async function handleLearn(ctx: Context, ownerId: number, text: string): Promise<void> {
  const target = extractAtUsername(text);
  if (!target) {
    await ctx.reply(
      'Whose chat is this? Include their @username, e.g. "this is my chat with @bekzod:" then paste the conversation.',
    );
    return;
  }

  let parsed: LearnResult;
  try {
    const raw = await generateJson(LEARN_PROMPT, `Contact: ${target}\n\nTranscript:\n${text}`);
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()) as LearnResult;
  } catch {
    await ctx.reply("I couldn't read that conversation. Make sure it's a normal pasted chat.");
    return;
  }

  const examples: ContactExample[] = Array.isArray(parsed.examples)
    ? parsed.examples
        .filter((e): e is ContactExample => {
          const x = e as Partial<ContactExample>;
          return !!x && typeof x.them === "string" && typeof x.me === "string" && x.them !== "" && x.me !== "";
        })
        .slice(0, MAX_CONTACT_EXAMPLES)
    : [];

  const rel = parsed.relationship ?? null;
  const tone = parsed.tone ?? null;
  const register = parsed.register === "sen" || parsed.register === "siz" ? parsed.register : null;

  if (!examples.length && !rel && !tone) {
    await ctx.reply("I couldn't pull much from that — try pasting more of the conversation.");
    return;
  }

  pending.set(ownerId, {
    commit: () => {
      if (rel || tone || register) upsertContact(target, stripNulls({ relationship: rel, tone, register }));
      const res = addContactExamples(target, examples);
      return res
        ? `✅ Learned ${res.count} example(s) for ${res.key}.`
        : "⚠️ Couldn't save — I need a valid @username.";
    },
  });

  const lines = [
    `From your chat with ${target}, here's what I picked up:`,
    rel ? `• Relationship: ${rel}` : null,
    tone ? `• Tone: ${tone}` : null,
    register ? `• You call them: ${register}` : null,
    `• ${examples.length} example exchange(s)`,
    "",
    'Save this to their profile? Reply "yes".',
  ].filter(Boolean);
  await ctx.reply(lines.join("\n"));
}

async function handleClear(ctx: Context, ownerId: number, domain: ParsedCommand["domain"]): Promise<void> {
  const knowledgeN = listFacts().length + listFaq().length;
  const contactsN = listContacts().length;

  if (domain === "knowledge") {
    if (!knowledgeN) {
      await ctx.reply("No facts or FAQ to clear.");
      return;
    }
    pending.set(ownerId, {
      commit: () => {
        const c = clearKnowledge();
        return `🗑️ Cleared ${c.facts} fact(s) and ${c.faq} FAQ.`;
      },
    });
    await ctx.reply(`⚠️ This permanently deletes all ${knowledgeN} fact(s)/FAQ. Reply "yes" to confirm.`);
    return;
  }

  if (domain === "contact") {
    if (!contactsN) {
      await ctx.reply("No contacts to clear.");
      return;
    }
    pending.set(ownerId, { commit: () => `🗑️ Cleared ${clearContacts()} contact(s).` });
    await ctx.reply(`⚠️ This permanently deletes all ${contactsN} contact(s). Reply "yes" to confirm.`);
    return;
  }

  if (domain === "all") {
    if (!knowledgeN && !contactsN) {
      await ctx.reply("Nothing to clear.");
      return;
    }
    pending.set(ownerId, {
      commit: () => {
        const c = clearKnowledge();
        const n = clearContacts();
        return `🗑️ Cleared ${n} contact(s), ${c.facts} fact(s), and ${c.faq} FAQ.`;
      },
    });
    await ctx.reply(
      `⚠️ This permanently deletes ALL ${contactsN} contact(s) and ${knowledgeN} fact(s)/FAQ. Reply "yes" to confirm.`,
    );
    return;
  }

  await ctx.reply('Clear what? Try "clear all facts", "clear all contacts", or "reset everything".');
}

async function handleKnowledge(ctx: Context, ownerId: number, cmd: ParsedCommand): Promise<void> {
  switch (cmd.action) {
    case "list": {
      const facts = listFacts();
      const faq = listFaq();
      if (!facts.length && !faq.length) {
        await ctx.reply("I don't have any facts saved about you yet.");
        return;
      }
      const parts: string[] = [];
      if (facts.length) parts.push("Facts:\n" + facts.map((f) => `• ${f}`).join("\n"));
      if (faq.length) parts.push("FAQ:\n" + faq.map((e) => `• ${e.q} → ${e.a}`).join("\n"));
      await ctx.reply(parts.join("\n\n"));
      return;
    }

    case "delete": {
      if (!cmd.match) {
        await ctx.reply("What should I forget? e.g. \"forget the fact about weekends\".");
        return;
      }
      const hits = findKnowledge(cmd.match);
      if (hits.length > 1) {
        // A loose match ("doston") can hit every fact; never delete several without a yes.
        const match = cmd.match;
        pending.set(ownerId, {
          commit: () => `🗑️ Removed ${removeKnowledge(match).length} item(s).`,
        });
        await ctx.reply(
          `"${match}" matches ${hits.length} items:\n${hits.map((r) => `• ${r}`).join("\n")}\n\nRemove all of them? (yes/no)`,
        );
        return;
      }
      const removed = removeKnowledge(cmd.match);
      await ctx.reply(
        removed.length
          ? `🗑️ Removed:\n${removed.map((r) => `• ${r}`).join("\n")}`
          : `Nothing matched "${cmd.match}".`,
      );
      return;
    }

    case "add":
    case "set": {
      if (cmd.faqQuestion && cmd.faqAnswer) {
        const q = cmd.faqQuestion;
        const a = cmd.faqAnswer;
        pending.set(ownerId, {
          commit: () => {
            addFaq(q, a);
            return "✅ Saved that guidance.";
          },
        });
        await ctx.reply(`Add this Q&A?\n\nIf asked: "${q}"\nYou'll say: ${a}\n\nReply "yes" to save.`);
        return;
      }
      if (cmd.fact) {
        const fact = cmd.fact;
        pending.set(ownerId, {
          commit: () => {
            addFact(fact);
            return "✅ Added that fact.";
          },
        });
        await ctx.reply(`Add this fact?\n\n"${fact}"\n\nReply "yes" to save.`);
        return;
      }
      await ctx.reply('What should I remember? e.g. "add a fact: I\'m based in Tashkent".');
      return;
    }

    default:
      await ctx.reply(helpText());
  }
}

async function handleContact(ctx: Context, ownerId: number, cmd: ParsedCommand): Promise<void> {
  switch (cmd.action) {
    case "list": {
      const all = listContacts();
      if (!all.length) {
        await ctx.reply("No saved contacts yet.");
        return;
      }
      const lines = all.map(
        ({ key, contact }) => `• ${key} — ${contact.relationship ?? "?"}${contact.name ? ` (${contact.name})` : ""}`,
      );
      await ctx.reply("Your contacts:\n" + lines.join("\n"));
      return;
    }

    case "get": {
      if (!cmd.target) {
        await ctx.reply("Who do you mean? Give me their @username or numeric id.");
        return;
      }
      const c = getContactByTarget(cmd.target);
      const key = normalizeTarget(cmd.target) ?? cmd.target;
      await ctx.reply(c ? contactCard(key, c) : `I don't have ${cmd.target} saved.`);
      return;
    }

    case "delete": {
      if (!cmd.target) {
        await ctx.reply("Who should I forget? Give me their @username or numeric id.");
        return;
      }
      const ok = deleteContact(cmd.target);
      await ctx.reply(ok ? `🗑️ Forgot ${normalizeTarget(cmd.target)}.` : `I don't have ${cmd.target} saved.`);
      return;
    }

    case "add":
    case "set": {
      const key = cmd.target ? normalizeTarget(cmd.target) : null;
      if (!key) {
        await ctx.reply(
          "I need a @username or numeric chat_id to tag them. What's theirs? " +
            "(When someone messages you, I log their id — check the bot logs.)",
        );
        return;
      }
      const patch: Contact = stripNulls({
        name: cmd.name,
        relationship: cmd.relationship,
        gender: cmd.gender,
        register: cmd.register === "sen" || cmd.register === "siz" ? cmd.register : null,
        tone: cmd.tone,
        notes: cmd.notes,
        mode: cmd.mode && ["auto", "draft", "off"].includes(cmd.mode) ? cmd.mode : null,
      });
      const target = cmd.target!;
      const preview: Contact = { ...getContactByTarget(target), ...patch };
      pending.set(ownerId, {
        commit: () => {
          const res = upsertContact(target, patch);
          return res ? `✅ Saved ${res.key}.` : "⚠️ Couldn't save — I need a valid @username or numeric id.";
        },
      });
      await ctx.reply(`Got it — save this?\n\n${contactCard(key, preview)}\n\nReply "yes" to save, or tell me what to change.`);
      return;
    }

    default:
      await ctx.reply(helpText());
  }
}

/**
 * /link <title> <url> [prefill: <first message>] — a link the bot may share, and (with a
 * prefill) the text of a Telegram chat link for it, so new chats are traced to that video.
 */
function handleLink(args: string): string {
  const m = args.match(/^(.+?)\s+(https?:\/\/\S+)(?:\s+prefill:\s*(.+))?$/is);
  if (!m) {
    const list = listResources();
    return (
      (list.length
        ? `🔗 Links I may share:\n${list.map((r) => `• ${r.title}: ${r.url}${r.prefill ? `\n   chat-link text: «${r.prefill}»` : ""}`).join("\n")}\n\n`
        : "No links yet.\n\n") +
      "Add one: /link video04 https://youtu.be/xyz prefill: Salom! Video04 ni ko'rdim"
    );
  }
  const [, title, url, prefill] = m;
  saveResource({ title: title!.trim(), url: url!.trim(), ...(prefill ? { prefill: prefill.trim() } : {}) });
  return (
    `✅ Saved «${title!.trim()}» — I may share ${url!.trim()} from now on.` +
    (prefill
      ? `\n\nNow create the matching chat link: Telegram → Settings → Business → Links to Chat → new link, message:\n«${prefill.trim()}»\nPut that link under the video. Chats that start with it are counted for «${title!.trim()}».`
      : "")
  );
}

function helpText(): string {
  return [
    "I'm Donna — I manage your contacts and the facts I know about you. Just tell me in plain words:",
    "",
    "👤 Contacts",
    '• Add / update — "treat @ali as my client, formal, he\'s a he"',
    '• Learn from a real chat — "this is my chat with @bekzod:" then paste the conversation',
    '• Remove — "forget @ali"',
    '• View — "who is @ali" · "list my contacts"',
    '• Reply mode — "drafts only for @mom" · "don\'t reply to @boss" · "auto for @ali"',
    '• Checklist — "send @ali a checklist for the logo: brand colors, old logo, examples" (sent as you; I tell you when they tick)',
    '  (or tap 🤖 → Manage Bot inside any chat)',
    "",
    "🧲 Leads — /leads shows people asking about work, with task / volume / budget / deadline",
    "🩺 /status — is it running, drafts waiting, today's counts, Claude usage and any problems",
    "🧑‍🏫 /setup — 13 quick questions that teach me your work and how you text",
    "⏳ /busy filming until 18:00 — replies say so until then · /free ends it",
    "🔗 /link — links I may share; /link video04 <url> prefill: <text> traces chats to a video",
    "❓ When someone asks what I don't know, I ask you — reply to my message and I draft the answer",
    "📎 Send me a Telegram Desktop export (result.json) — I learn how you text from your real chats (preview first, saved only when you tap Save)",
    "📌 /promises — what you've told people you'll do; I remind you before each is due",
    "📝 /task @ali find out his budget and deadline — I work on it when he writes and tell you the result · /tasks lists them",
    "📋 /brief @ali — catch up on a chat I've been answering (or Manage Bot → Catch me up)",
    "🚨 A real emergency rings you even in quiet hours",
    "",
    "📇 Facts about you",
    '• Add a fact — "add a fact: I don\'t work weekends"',
    '• Add a Q&A — "when someone asks for my email, tell them to message me here"',
    '• Remove — "forget the fact about weekends"',
    '• View — "what do you know about me"',
    "",
    "🧹 Clear (asks to confirm first)",
    '• "clear all facts" · "clear all contacts" · "reset everything"',
  ].join("\n");
}
