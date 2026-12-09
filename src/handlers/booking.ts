import { Bot, InlineKeyboard, type Api } from "grammy";
import { generateReply } from "../ai";
import { canOfferSlots, freeSlots, slotLabel, slotStillFree } from "../profile/calendar";
import { chatInfo, chatLabel, kvGet, kvPrefix, kvSet } from "../store/db";
import { addMessage, getHistory, sessionKey } from "../store/sessions";
import { OWNER_TIMEZONE } from "../profile/schedule";
import { composeSystemPrompt } from "./business";

/**
 * Meeting slots. When a contact wants to meet or call, the model ends its reply with
 * [[SLOTS]]; we strip it and attach up to three free times from the calendar as buttons.
 * The contact taps one, the owner gets Confirm / Decline, and only Confirm sends a
 * confirmation into the chat. The model never writes a time itself, so it can't promise
 * one the owner doesn't have.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);
const SLOTS_TOKEN = "[[SLOTS]]";
const MEETING_MIN = Math.max(15, Number(process.env.MEETING_MINUTES) || 60);

export function slotsDirective(): string {
  if (!canOfferSlots()) return "";
  return `If they want to meet or have a call and it makes sense to agree, don't name any times yourself: write a short line inviting them to pick a time and end your message with ${SLOTS_TOKEN} — buttons with my free times get attached there. Use it at most once per conversation unless they ask again.`;
}

/** Strips the token; returns the free slot starts (epoch ms) to attach, if any. */
export function extractSlots(reply: string): { reply: string; slots?: number[]; noSlots?: boolean } {
  if (!reply.includes(SLOTS_TOKEN)) return { reply };
  const clean = reply.split(SLOTS_TOKEN).join("").trim();
  const slots = freeSlots(3, MEETING_MIN).map((d) => d.getTime());
  // "Pick a time" with no buttons under it is a broken promise — the caller holds it.
  return slots.length ? { reply: clean, slots } : { reply: clean, noSlots: true };
}

/** Slots from a draft approved later may have filled up: keep the free ones, else offer fresh. */
export function refreshSlots(slots: number[], chatId: number): number[] {
  const still = slots.filter((t) => slotStillFree(new Date(t), MEETING_MIN, chatId));
  return still.length ? still : freeSlots(3, MEETING_MIN).map((d) => d.getTime());
}

export function slotKeyboard(slots: number[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const t of slots) kb.text(slotLabel(new Date(t)), `bk:${Math.round(t / 60_000)}`);
  return kb;
}

export function slotsSummary(slots: number[]): string {
  return `offers times: ${slots.map((t) => slotLabel(new Date(t))).join(" · ")}`;
}

interface Booking {
  t: number;
  bizConnId: string;
  messageId: number;
  status: "picked" | "confirmed" | "declined";
  /** When the contact picked it; an unconfirmed pick stops holding the slot after a day. */
  at?: number;
  /** The owner was reminded about an unconfirmed pick. */
  reminded?: boolean;
}

const confirmKeyboard = (chatId: number) =>
  new InlineKeyboard().text("✅ Confirm", `bc:yes:${chatId}`).text("❌ Decline", `bc:no:${chatId}`);

/** Once a minute: a pick nobody confirmed for an hour leaves the contact staring at ⏳. */
export async function bookingWatchdog(api: Api): Promise<void> {
  for (const { k, v } of kvPrefix("booking:")) {
    const b = JSON.parse(v) as Booking;
    if (b.status !== "picked" || b.reminded || !b.at || Date.now() - b.at < 3_600_000 || b.t < Date.now()) continue;
    const chatId = Number(k.slice("booking:".length));
    kvSet(k, JSON.stringify({ ...b, reminded: true }));
    await api
      .sendMessage(OWNER_USER_ID, `⏰ ${chatLabel(chatId)} picked ${slotLabel(new Date(b.t))} an hour ago and is still waiting for your confirmation.`, {
        reply_markup: confirmKeyboard(chatId),
      })
      .catch(() => undefined);
  }
}

function gcalLink(chatId: number, t: number): string {
  const fmt = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: `Call with ${chatLabel(chatId)}`,
    dates: `${fmt(t)}/${fmt(t + MEETING_MIN * 60_000)}`,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

const CONFIRM_INSTRUCTION = (label: string) =>
  `(Not from them: they picked ${label} from the times you offered, and you have confirmed it yourself — ignore any rule about not agreeing to meetings right now. Write a one-line confirmation in the language of the conversation, WITHOUT writing the date or time: a line with the exact time is added under your message. Message only.)`;

// The exact time goes in a fixed line, never in model wording, with the time zone for
// people writing from abroad.
const zoneOffset = (t: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: OWNER_TIMEZONE, timeZoneName: "shortOffset" })
    .formatToParts(new Date(t))
    .find((p) => p.type === "timeZoneName")?.value.replace("GMT", "UTC") ?? "";
const timeLine = (label: string, t: number) =>
  `🗓 ${label} (${OWNER_TIMEZONE.split("/").pop()?.replace("_", " ")}, ${zoneOffset(t)})`;

export function registerBookingHandlers(bot: Bot): void {
  // The contact taps a time inside the business chat.
  bot.callbackQuery(/^bk:(\d+|wait)$/, async (ctx) => {
    const msg = ctx.callbackQuery.message;
    if (!msg || ctx.match![1] === "wait") {
      await ctx.answerCallbackQuery({ text: "⏳" });
      return;
    }
    if (ctx.from.id === OWNER_USER_ID) {
      await ctx.answerCallbackQuery({ text: "These buttons are for them to pick a time." });
      return;
    }
    const chatId = msg.chat.id;
    const bizConnId = msg.business_connection_id ?? chatInfo(chatId)?.bizConnId;
    const t = Number(ctx.match![1]) * 60_000;
    if (!bizConnId) {
      await ctx.answerCallbackQuery();
      return;
    }
    if (!slotStillFree(new Date(t), MEETING_MIN, chatId)) {
      await ctx.answerCallbackQuery({ text: "⌛ This time is no longer available.", show_alert: true });
      return;
    }
    const label = slotLabel(new Date(t));
    kvSet(`booking:${chatId}`, JSON.stringify({ t, bizConnId, messageId: msg.message_id, status: "picked", at: Date.now() } satisfies Booking));
    await ctx.answerCallbackQuery({ text: `✓ ${label}` });
    // So "is it OK then?" afterwards makes sense to the bot.
    addMessage(sessionKey(bizConnId, chatId), "user", `[picked ${label} from the offered times — waiting for your confirmation]`);
    await ctx.api
      .editMessageReplyMarkup(chatId, msg.message_id, {
        business_connection_id: bizConnId,
        reply_markup: new InlineKeyboard().text(`⏳ ${label}`, "bk:wait"),
      })
      .catch((err) => console.warn(`Couldn't update slot buttons in chat ${chatId}: ${(err as Error).message}`));
    await ctx.api.sendMessage(
      OWNER_USER_ID,
      `📅 ${chatLabel(chatId)} picked ${label} (${MEETING_MIN} min).\nConfirm sends them a confirmation as you.`,
      {
        reply_markup: confirmKeyboard(chatId),
      },
    );
  });

  // The owner confirms or declines in his DM with the bot.
  bot.callbackQuery(/^bc:(yes|no):(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== OWNER_USER_ID) return;
    const [, answer, id] = ctx.match as RegExpMatchArray;
    const chatId = Number(id);
    const raw = kvGet(`booking:${chatId}`);
    const b = raw ? (JSON.parse(raw) as Booking) : undefined;
    const original = ctx.callbackQuery.message && "text" in ctx.callbackQuery.message ? ctx.callbackQuery.message.text ?? "" : "";
    const close = (outcome: string) => ctx.editMessageText(`${original}\n\n${outcome}`).catch(() => undefined);
    if (!b || b.status !== "picked") {
      await close("⌛ Already handled.");
      return;
    }
    const label = slotLabel(new Date(b.t));
    const clearButtons = () =>
      ctx.api
        .editMessageReplyMarkup(chatId, b.messageId, { business_connection_id: b.bizConnId, reply_markup: new InlineKeyboard() })
        .catch(() => undefined);

    if (answer === "no") {
      kvSet(`booking:${chatId}`, JSON.stringify({ ...b, status: "declined" }));
      await clearButtons();
      await close("❌ Declined — nothing was sent. Tell them yourself.");
      return;
    }

    const key = sessionKey(b.bizConnId, chatId);
    try {
      const line = (
        await generateReply(composeSystemPrompt(chatId, chatInfo(chatId)?.username, { key }), getHistory(key), CONFIRM_INSTRUCTION(label))
      )
        .replace(/\[\[[^\]]*\]\]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const text = `${line}\n${timeLine(label, b.t)}`.trim();
      await ctx.api.sendMessage(chatId, text, { business_connection_id: b.bizConnId });
      addMessage(key, "model", text);
      kvSet(`booking:${chatId}`, JSON.stringify({ ...b, status: "confirmed" }));
      await clearButtons();
      await close(`✅ Confirmed and sent: “${text}”\nAdd it to your calendar: ${gcalLink(chatId, b.t)}`);
    } catch (err) {
      await close(`⚠️ Couldn't send the confirmation: ${(err as Error).message}`);
    }
  });
}
