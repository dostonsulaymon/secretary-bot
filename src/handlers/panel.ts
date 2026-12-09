import { Bot, Context, InlineKeyboard } from "grammy";
import { CONTACT_MODES, getContactMode, setContactMode, type ContactMode } from "../profile/contacts";
import { chatInfo, chatLabel } from "../store/db";
import { MODE_LABEL } from "./admin";

/**
 * The "Manage Bot" bar Telegram shows inside a managed chat opens the bot with
 * `/start bizChat<chat_id>`. We answer with that chat's reply mode as buttons, so the
 * owner can switch a person to drafts-only or off without typing anything.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);

function panel(chatId: number): { text: string; kb: InlineKeyboard } {
  const info = chatInfo(chatId);
  const mode = getContactMode(chatId, info?.username);
  const kb = new InlineKeyboard();
  for (const m of CONTACT_MODES) kb.text(`${m === mode ? "• " : ""}${MODE_LABEL[m]}`, `md:${m}:${chatId}`);
  return { text: `Chat with ${chatLabel(chatId)}\nReplies: ${MODE_LABEL[mode]}`, kb };
}

/** Returns true if the owner's message was a Manage Bot deep link and was handled. */
export async function handleManageBot(ctx: Context, text: string): Promise<boolean> {
  const m = text.trim().match(/^\/start bizChat(-?\d+)$/);
  if (!m) return false;
  const p = panel(Number(m[1]));
  await ctx.reply(p.text, { reply_markup: p.kb });
  return true;
}

export function registerPanelHandlers(bot: Bot): void {
  bot.callbackQuery(/^md:(auto|draft|off):(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== OWNER_USER_ID) return;
    const [, mode, id] = ctx.match as RegExpMatchArray;
    const chatId = Number(id);
    setContactMode(chatId, mode as ContactMode);
    const p = panel(chatId);
    await ctx.editMessageText(p.text, { reply_markup: p.kb }).catch(() => undefined);
  });
}
