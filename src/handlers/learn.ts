import { Bot, InlineKeyboard, type Api } from "grammy";
import { db } from "../store/db";
import { addContactExamples, getContactByTarget, MAX_CONTACT_EXAMPLES, type ContactExample } from "../profile/contacts";

/**
 * Learn from the owner's own replies. When the owner answers a contact by hand, that
 * (their message → owner's reply) pair is the best possible voice example. Pairs are
 * collected per chat; once LEARN_BATCH are waiting, the owner gets one DM with
 * Save / Skip buttons. Nothing reaches contacts.json without that tap.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);
export const LEARN_ENABLED = (process.env.LEARN_FROM_REPLIES ?? "true").toLowerCase() !== "false";
const LEARN_BATCH = 5;

interface Row {
  id: number;
  them: string;
  me: string;
  username: string | null;
}

const insert = db.prepare(
  "INSERT INTO learned_examples (chat_id, username, them, me, ts) VALUES (?, ?, ?, ?, ?)",
);
const selectByStatus = db.prepare(
  "SELECT id, them, me, username FROM learned_examples WHERE chat_id = ? AND status = ? ORDER BY id",
);
const setStatus = db.prepare("UPDATE learned_examples SET status = ? WHERE chat_id = ? AND status = ?");

export async function recordOwnerReply(
  api: Api,
  chatId: number,
  username: string | undefined,
  them: string,
  me: string,
): Promise<void> {
  if (!LEARN_ENABLED || !them.trim() || !me.trim()) return;
  insert.run(chatId, username ?? null, them.slice(0, 600), me.slice(0, 600), Date.now());

  const waiting = selectByStatus.all(chatId, "new") as unknown as Row[];
  if (waiting.length < LEARN_BATCH) return;
  // One open offer per chat: otherwise the old message's Save would also save the new batch.
  if ((selectByStatus.all(chatId, "offered") as unknown[]).length) return;

  setStatus.run("offered", chatId, "new");
  const who = username ? `@${username}` : `chat ${chatId}`;
  const list = waiting.map((r, i) => `${i + 1}. Them: ${r.them}\n   You: ${r.me}`).join("\n");
  const kb = new InlineKeyboard()
    .text("✅ Save to their profile", `lr:save:${chatId}`)
    .text("❌ Skip", `lr:skip:${chatId}`);
  await api
    .sendMessage(
      OWNER_USER_ID,
      `🧠 You answered ${who} yourself ${waiting.length} times. Save these as examples of how you talk to them?\n\n${list}`,
      { reply_markup: kb },
    )
    .catch((err) => console.warn(`Couldn't offer learned examples: ${(err as Error).message}`));
}

/** Where examples go: an existing contact entry if there is one, else @username, else chat_id. */
function targetFor(chatId: number, username: string | null): string {
  if (getContactByTarget(String(chatId))) return String(chatId);
  if (username) return `@${username}`;
  return String(chatId);
}

export function registerLearnHandlers(bot: Bot): void {
  bot.callbackQuery(/^lr:(save|skip):(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== OWNER_USER_ID) return;
    const [, action, rawId] = ctx.match as RegExpMatchArray;
    const chatId = Number(rawId);
    const offered = selectByStatus.all(chatId, "offered") as unknown as Row[];
    const original =
      ctx.callbackQuery.message && "text" in ctx.callbackQuery.message ? ctx.callbackQuery.message.text ?? "" : "";

    if (!offered.length) {
      await ctx.editMessageText(`${original}\n\n⌛ Already handled.`).catch(() => undefined);
      return;
    }
    if (action === "skip") {
      setStatus.run("skipped", chatId, "offered");
      await ctx.editMessageText(`${original}\n\n❌ Skipped.`).catch(() => undefined);
      return;
    }

    const examples: ContactExample[] = offered.map((r) => ({ them: r.them, me: r.me }));
    const target = targetFor(chatId, offered[0]!.username);
    const before = getContactByTarget(target)?.examples?.length ?? 0;
    const result = addContactExamples(target, examples);
    if (!result) {
      await ctx.editMessageText(`${original}\n\n⚠️ Couldn't save — no usable contact key.`).catch(() => undefined);
      return;
    }
    setStatus.run("saved", chatId, "offered");
    await ctx
      .editMessageText(
        `${original}\n\n✅ Saved to ${result.key} (${result.count} examples on file` +
          (before + examples.length > MAX_CONTACT_EXAMPLES
            ? `; the ${before + examples.length - MAX_CONTACT_EXAMPLES} oldest were rotated out — max ${MAX_CONTACT_EXAMPLES}).`
            : ")."),
      )
      .catch(() => undefined);
  });
}
