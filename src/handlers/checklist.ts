import type { Api } from "grammy";
import type { Message } from "grammy/types";
import { chatLabel, findChat } from "../store/db";
import { addExchange, sessionKey } from "../store/sessions";

/**
 * Checklists sent AS the owner (Bot API 9.1, business accounts only): e.g. the files and
 * answers a client still owes. The contact ticks items in the chat; each tick reaches us
 * as a service message and the owner gets a one-line DM.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);
const MAX_TASKS = 30; // Telegram's limit per checklist

export async function sendChecklist(api: Api, target: string, title: string, items: string[]): Promise<string> {
  const chat = findChat(target);
  if (!chat) return `⚠️ I haven't seen a chat with ${target} yet — they need to have written to you first.`;
  const tasks = items.map((t) => t.trim()).filter(Boolean).slice(0, MAX_TASKS);
  if (!tasks.length) return "⚠️ The checklist has no items.";
  try {
    await api.sendChecklist(chat.bizConnId, chat.chatId, {
      title: title.trim().slice(0, 255) || "Checklist",
      tasks: tasks.map((text, i) => ({ id: i + 1, text: text.slice(0, 100) })),
      others_can_mark_tasks_as_done: true,
    });
    addExchange(sessionKey(chat.bizConnId, chat.chatId), "[checklist requested by me]", `[sent a checklist: ${title} — ${tasks.join("; ")}]`);
    return `✅ Sent the checklist to ${chatLabel(chat.chatId)}. I'll tell you when they tick things off.`;
  } catch (err) {
    return `⚠️ Couldn't send it: ${(err as Error).message}`;
  }
}

/** A contact ticked (or unticked) items on one of our checklists. */
export async function reportChecklistTicks(api: Api, msg: Message): Promise<void> {
  const done = msg.checklist_tasks_done;
  if (!done || !Number.isFinite(OWNER_USER_ID)) return;
  const tasks = done.checklist_message?.checklist?.tasks ?? [];
  const name = (ids?: number[]) =>
    (ids ?? []).map((id) => tasks.find((t) => t.id === id)?.text ?? `item ${id}`);
  const ticked = name(done.marked_as_done_task_ids);
  const unticked = name(done.marked_as_not_done_task_ids);
  const remaining = tasks.length
    ? tasks.filter((t) => !t.completion_date && !(done.marked_as_done_task_ids ?? []).includes(t.id)).length
    : undefined;
  const lines = [
    `☑️ ${chatLabel(msg.chat.id)} updated “${done.checklist_message?.checklist?.title ?? "your checklist"}”`,
    ...ticked.map((t) => `  ✅ ${t}`),
    ...unticked.map((t) => `  ↩️ ${t}`),
    remaining !== undefined ? (remaining === 0 ? "  All done 🎉" : `  ${remaining} left`) : null,
  ].filter(Boolean);
  await api.sendMessage(OWNER_USER_ID, lines.join("\n"), { disable_notification: true }).catch(() => undefined);
}
