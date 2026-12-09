import "dotenv/config";
import { Bot } from "grammy";
import { registerBusinessHandlers, refreshConnections, remindPendingDrafts, recoverInbox, inboxWatchdog } from "./handlers/business";
import { draftWatchdog } from "./handlers/approval";
import { registerDirectHandlers } from "./handlers/direct";
import { registerApprovalHandlers } from "./handlers/approval";
import { registerLearnHandlers } from "./handlers/learn";
import { registerPanelHandlers } from "./handlers/panel";
import { registerBookingHandlers, bookingWatchdog } from "./handlers/booking";
import { registerLeadHandlers } from "./handlers/leads";
import { promiseWatchdog, registerPromiseHandlers } from "./handlers/promises";
import { registerTaskHandlers, taskWatchdog } from "./handlers/tasks";
import { registerImportHandlers } from "./handlers/importFile";
import { kvSet } from "./store/db";
import { isQuietHours } from "./profile/schedule";
import { startDailyDigest } from "./handlers/digest";
import { startCalendarSync } from "./profile/calendar";
import { reportProviders } from "./ai";
import { runBootChecks } from "./health";

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  throw new Error("TELEGRAM_BOT_TOKEN is not set in the environment");
}
if (!Number.isFinite(Number(process.env.OWNER_USER_ID))) {
  console.warn("OWNER_USER_ID is not set or not numeric — owner notifications and self-filtering are disabled.");
}

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);

const bot = new Bot(token);

// For /status: when Telegram last delivered anything at all.
bot.use((_ctx, next) => {
  kvSet("last_update", String(Date.now()));
  return next();
});

// Order matters only for clarity; business_* and message are distinct update types.
registerBusinessHandlers(bot);
registerDirectHandlers(bot);
registerApprovalHandlers(bot); // Send / Edit / I'll answer buttons on held drafts
registerLearnHandlers(bot); // Save / Skip buttons on learned voice examples
registerPanelHandlers(bot); // reply-mode buttons from the in-chat Manage Bot bar
registerBookingHandlers(bot); // meeting-slot buttons (contact) and Confirm / Decline (owner)
registerLeadHandlers(bot); // "Not a lead" on lead DMs
registerPromiseHandlers(bot); // Done / Tomorrow / Drop on promise reminders
registerTaskHandlers(bot); // Cancel / Not done yet on tasks
registerImportHandlers(bot); // Save / Cancel on a Telegram-export preview

// Nightly "what did my secretary do today?" report to the owner.
startDailyDigest(bot);

// Real free/busy from the owner's calendar feed (no-op without CALENDAR_ICS_URL).
startCalendarSync();

// Global error boundary — never let a handler crash the process.
bot.catch((err) => {
  console.error(`Error while handling update ${err.ctx.update.update_id}:`, err.error);
});

// HEARTBEAT_URL: an uptime monitor's ping URL (e.g. healthchecks.io). Pinged every minute
// while polling runs; when the pings stop, the monitor alerts the owner — the bot can't
// report its own death.
function startHeartbeat(): void {
  const url = process.env.HEARTBEAT_URL;
  if (!url) return;
  const ping = () => {
    if (bot.isRunning()) fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  };
  ping();
  setInterval(ping, 60_000).unref?.();
}

// Quiet hours are quiet: every DM to the owner is silent then, unless its sender asked for
// sound explicitly (only an urgent draft does).
bot.api.config.use((prev, method, payload, signal) => {
  const p = payload as { chat_id?: unknown; disable_notification?: boolean };
  if (method === "sendMessage" && p.chat_id === OWNER_USER_ID && p.disable_notification === undefined && isQuietHours()) {
    p.disable_notification = true;
  }
  return prev(method, payload, signal);
});

async function main(): Promise<void> {
  // Long polling and webhooks are mutually exclusive — clear any stale webhook.
  await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => undefined);

  // Resolve and validate AI provider routing before we accept any traffic.
  await reportProviders();

  // Connections and history live in SQLite now; re-sync rights changed while we were down.
  await refreshConnections(bot.api);
  // Replies that were waiting for approval when the bot stopped are DM'd again.
  await remindPendingDrafts(bot.api);
  await runBootChecks(bot.api);
  // Messages that were waiting for an answer when the bot stopped.
  recoverInbox(bot);
  // Nobody waits unnoticed: held drafts and unanswered chats are re-raised to the owner.
  setInterval(() => {
    draftWatchdog(bot.api)
      .then(() => inboxWatchdog(bot.api))
      .then(() => bookingWatchdog(bot.api))
      .then(() => promiseWatchdog(bot.api))
      .then(() => taskWatchdog(bot.api))
      .catch((err) => console.error("Watchdog failed:", err));
  }, 60_000).unref?.();

  console.log("Starting Secretary Mode bot…");
  await bot.start({
    // Business updates are NOT delivered unless explicitly requested.
    allowed_updates: [
      "message",
      "callback_query",
      "business_connection",
      "business_message",
      "edited_business_message",
      "deleted_business_messages",
    ],
    onStart: (info) => {
      console.log(`@${info.username} is live in Secretary Mode.`);
      startHeartbeat();
    },
  });
}

// Graceful shutdown.
process.once("SIGINT", () => bot.stop());
process.once("SIGTERM", () => bot.stop());

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
