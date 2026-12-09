import { Bot, Context, InlineKeyboard } from "grammy";
import {
  currentState,
  formatPreview,
  formatSaved,
  parseExport,
  planImport,
  readExportJson,
  saveImport,
  type ParsedExport,
} from "../profile/importExport";
import { downloadFile } from "./business";

/**
 * The owner sends the bot a Telegram Desktop export (result.json) as a file. We show what
 * it would teach — counts and every general voice pair — and write voice.json / contacts.json
 * only after he taps Save. Message texts never go to the console, only counts.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);
// Bot API getFile refuses anything larger.
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const PREVIEW_TTL_MS = 10 * 60 * 1000;

const TOO_BIG =
  "That file is over 20 MB — Telegram doesn't let a bot download it. Run this on the machine " +
  "where I live, from my folder:\n\n" +
  "npx ts-node scripts/import-export.ts /path/to/result.json\n\n" +
  "It prints the same preview. Add --save to write it, then restart me (pm2 restart secretary-bot).";

// One preview at a time, tied to the message that carries its buttons (the last one when
// the preview needs several) so an older preview's buttons can't save a newer file.
let pending: { parsed: ParsedExport; messageId: number } | undefined;

/** Called for owner DMs that carry a document. True if it was a .json file and was handled. */
export async function consumeExportFile(ctx: Context): Promise<boolean> {
  const doc = ctx.message?.document;
  if (!doc || ctx.from?.id !== OWNER_USER_ID) return false;
  if (!doc.file_name?.toLowerCase().endsWith(".json")) return false;

  if ((doc.file_size ?? 0) > MAX_DOWNLOAD_BYTES) {
    await ctx.reply(TOO_BIG);
    return true;
  }

  let text: string;
  try {
    text = Buffer.from(await downloadFile(ctx.api, doc.file_id), "base64").toString("utf8");
  } catch (err) {
    console.warn(`[import] download failed: ${(err as Error).message}`);
    await ctx.reply("Couldn't download that file from Telegram — send it again in a minute.");
    return true;
  }

  let parsed: ParsedExport;
  try {
    parsed = parseExport(readExportJson(text), OWNER_USER_ID);
  } catch (err) {
    await ctx.reply(`Can't use that file: ${(err as Error).message}.`);
    return true;
  }

  console.log(`[import] export read: ${parsed.chats} chats, ${parsed.messages} messages, ${parsed.pairs.length} clean pairs`);
  if (!parsed.pairs.length) {
    await ctx.reply(
      `Read ${parsed.chats} chat(s) and ${parsed.messages} messages, but found no usable exchange ` +
        "(someone writes, you answer within 6 hours, no numbers or links). Nothing to save.",
    );
    return true;
  }

  const kb = new InlineKeyboard().text("✅ Save", "ix:save").text("❌ Cancel", "ix:cancel");
  let parts: string[];
  try {
    parts = formatPreview(planImport(parsed, currentState()));
  } catch (err) {
    // A voice.json or contacts.json that won't parse: say so instead of going quiet.
    await ctx.reply(`⚠️ Couldn't prepare the import: ${(err as Error).message.slice(0, 200)}`);
    return true;
  }
  const last = parts.pop() ?? "";
  for (const part of parts) await ctx.reply(part);
  const sent = await ctx.reply(last, { reply_markup: kb });
  const held = { parsed, messageId: sent.message_id };
  pending = held;
  setTimeout(() => {
    if (pending === held) pending = undefined;
  }, PREVIEW_TTL_MS).unref();
  return true;
}

export function registerImportHandlers(bot: Bot): void {
  bot.callbackQuery(/^ix:(save|cancel)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== OWNER_USER_ID) return;
    const [, action] = ctx.match as RegExpMatchArray;
    const held = pending?.messageId === ctx.callbackQuery.message?.message_id ? pending : undefined;
    await ctx.editMessageReplyMarkup().catch(() => undefined);

    if (!held) {
      await ctx.reply("⌛ That preview expired (10 minutes) or was replaced — send the file again.");
      return;
    }
    pending = undefined;
    if (action === "cancel") {
      await ctx.reply("❌ Cancelled — nothing was written.");
      return;
    }

    let plan: ReturnType<typeof saveImport>;
    try {
      plan = saveImport(held.parsed);
    } catch (err) {
      await ctx.reply(`⚠️ Couldn't save the import: ${(err as Error).message.slice(0, 200)}`);
      return;
    }
    const examples = plan.contacts.reduce((n, c) => n + c.examples.length, 0);
    console.log(`[import] saved ${plan.voice.length} voice examples, ${examples} examples for ${plan.contacts.length} contacts`);
    await ctx.reply(formatSaved(plan));
  });
}
