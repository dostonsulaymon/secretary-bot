import { randomBytes } from "crypto";
import { Bot, InlineKeyboard, type Api, type Context } from "grammy";
import { generateJson } from "../ai";

/**
 * Approve-before-send. The bot speaks *as* the owner, so a reply that quotes a price,
 * commits to a time or touches something sensitive is held as a draft and DM'd to the
 * owner with Send / Edit / I'll answer buttons instead of going out on its own.
 *
 *   APPROVAL_MODE=risky (default) — a classifier (admin provider) decides per reply
 *   APPROVAL_MODE=all             — every reply waits for the owner
 *   APPROVAL_MODE=off             — old behaviour, everything sends automatically
 *
 * Drafts live in memory: a restart drops pending ones (their buttons then say so).
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);

type Mode = "off" | "risky" | "all";
function parseMode(): Mode {
  const raw = (process.env.APPROVAL_MODE ?? "risky").trim().toLowerCase();
  return raw === "off" || raw === "all" ? raw : "risky";
}
export const APPROVAL_MODE = parseMode();

// Telegram only lets a business bot reply within 24h of the contact's last message.
const DRAFT_TTL_MS = 23 * 60 * 60_000;

const RISK_PROMPT = `An AI secretary replies on Telegram AS the account owner, in first person. You check one drafted reply before it is sent.
risky = true if the draft (or the exchange) does ANY of these:
- quotes, agrees to or negotiates a price, amount, payment, discount or salary
- commits the owner to a date, time, meeting, call, deadline, delivery or any promise to do something
- shares or confirms personal details (address, family, relationships, health, money, plans)
- accepts or refuses an offer, job, deal or request that matters
- the incoming message is angry, urgent, an emergency, legal, or about a complaint
risky = false for greetings, small talk, thanks, simple acknowledgements, and "I'll check and get back to you".
Return ONLY JSON: {"risky": true|false, "reason": "max 8 words"}`;

export interface RiskVerdict {
  risky: boolean;
  reason: string;
}

export async function checkRisk(incoming: string, draft: string): Promise<RiskVerdict> {
  if (APPROVAL_MODE === "off") return { risky: false, reason: "" };
  if (APPROVAL_MODE === "all") return { risky: true, reason: "approval mode: all" };
  try {
    const raw = await generateJson(RISK_PROMPT, `Incoming message:\n${incoming}\n\nDrafted reply:\n${draft}`);
    const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()) as {
      risky?: unknown;
      reason?: unknown;
    };
    return {
      risky: parsed.risky === true,
      reason: typeof parsed.reason === "string" ? parsed.reason : "",
    };
  } catch (err) {
    // If we can't tell, hold it: a late reply is cheaper than a wrong promise.
    return { risky: true, reason: `risk check failed (${(err as Error).message.slice(0, 60)})` };
  }
}

interface Draft {
  chatKey: string;
  label: string;
  incoming: string;
  reply: string;
  reason: string;
  createdAt: number;
  /** Sends `text` into the chat as the owner and records it; returns a status line. */
  send: (text: string) => Promise<string>;
  /** True if the owner has answered in that chat since the draft was made. */
  stale: () => boolean;
}

const drafts = new Map<string, Draft>();
let awaitingEdit: string | null = null;
let awaitingEditAt = 0;
// After this long, an unanswered Edit prompt lapses so a later DM is never sent by mistake.
const EDIT_WINDOW_MS = 10 * 60_000;

export async function requestApproval(api: Api, d: Omit<Draft, "createdAt">): Promise<void> {
  // A newer draft for the same chat supersedes the old one.
  for (const [id, old] of drafts) if (old.chatKey === d.chatKey) drafts.delete(id);

  const id = randomBytes(6).toString("hex");
  drafts.set(id, { ...d, createdAt: Date.now() });

  const kb = new InlineKeyboard()
    .text("✅ Send", `ap:send:${id}`)
    .text("✏️ Edit", `ap:edit:${id}`)
    .text("🙋 I'll answer", `ap:skip:${id}`);
  await api.sendMessage(
    OWNER_USER_ID,
    `📝 Holding a reply to ${d.label} for you${d.reason ? ` — ${d.reason}` : ""}.\n\n` +
      `They wrote:\n${clip(d.incoming, 1500)}\n\nI'd reply:\n${clip(d.reply, 2000)}`,
    { reply_markup: kb },
  );
}

// Telegram messages cap at 4096 chars; an over-long draft DM would fail and lose the reply.
function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

async function closeMessage(ctx: Context, outcome: string): Promise<void> {
  const original = ctx.callbackQuery?.message && "text" in ctx.callbackQuery.message
    ? ctx.callbackQuery.message.text ?? ""
    : "";
  await ctx.editMessageText(`${original}\n\n${outcome}`).catch(() => undefined);
}

export function registerApprovalHandlers(bot: Bot): void {
  bot.callbackQuery(/^ap:(send|edit|skip):([0-9a-f]+)$/, async (ctx) => {
    if (ctx.from.id !== OWNER_USER_ID) {
      await ctx.answerCallbackQuery();
      return;
    }
    const [, action, id] = ctx.match as RegExpMatchArray;
    const draft = id ? drafts.get(id) : undefined;
    if (!draft) {
      await ctx.answerCallbackQuery({ text: "This draft is gone — handled, replaced, or the bot restarted." });
      await closeMessage(ctx, "⌛ No longer pending.");
      return;
    }
    if (Date.now() - draft.createdAt > DRAFT_TTL_MS) {
      drafts.delete(id!);
      await ctx.answerCallbackQuery({ text: "Too old — Telegram's 24h reply window has passed." });
      await closeMessage(ctx, "⌛ Expired.");
      return;
    }

    if (action === "skip") {
      drafts.delete(id!);
      await ctx.answerCallbackQuery();
      await closeMessage(ctx, "🙋 Left for you.");
      return;
    }
    if (action === "edit") {
      awaitingEdit = id!;
      awaitingEditAt = Date.now();
      await ctx.answerCallbackQuery();
      await ctx.reply(`Send me the text to send to ${draft.label} instead (within 10 min). /cancel keeps the draft.`);
      return;
    }

    // send
    await ctx.answerCallbackQuery();
    if (draft.stale()) {
      drafts.delete(id!);
      await closeMessage(ctx, "↩️ Not sent — you already answered in that chat.");
      return;
    }
    drafts.delete(id!);
    await closeMessage(ctx, await draft.send(draft.reply));
  });
}

/**
 * Called for every owner DM before the admin parser. If the owner pressed Edit, their
 * next message is the replacement reply. Returns true if the message was consumed.
 */
export async function consumeOwnerEdit(ctx: Context, text: string): Promise<boolean> {
  if (!awaitingEdit) return false;
  if (Date.now() - awaitingEditAt > EDIT_WINDOW_MS) {
    awaitingEdit = null;
    return false;
  }
  const id = awaitingEdit;
  awaitingEdit = null;
  const draft = drafts.get(id);
  if (text.trim() === "/cancel") {
    await ctx.reply(draft ? "Kept the draft — its buttons still work." : "Nothing pending.");
    return true;
  }
  if (!draft) {
    await ctx.reply("That draft is gone — handled, replaced, or the bot restarted.");
    return true;
  }
  drafts.delete(id);
  if (draft.stale()) {
    await ctx.reply("↩️ Not sent — you already answered in that chat.");
    return true;
  }
  await ctx.reply(await draft.send(text));
  return true;
}
