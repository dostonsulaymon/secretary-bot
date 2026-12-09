import type { Api } from "grammy";
import { providerProblems } from "./ai";
import { listFacts, listFaq } from "./profile/facts";
import { voiceExampleCount } from "./profile/voice";
import { kvGet, kvSet } from "./store/db";

/**
 * Boot-time self check. Every item here is a way the bot fails *quietly* — voice notes
 * dropped, drafts DM'd into the void, replies in a template voice — so it is found at
 * boot and kept visible in /status rather than discovered by an annoyed contact.
 */

const OWNER_USER_ID = Number(process.env.OWNER_USER_ID);

export function healthProblems(): string[] {
  const raw = kvGet("health");
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export async function runBootChecks(api: Api): Promise<void> {
  const problems = await providerProblems();

  let ownerReachable = Number.isFinite(OWNER_USER_ID);
  if (ownerReachable) {
    try {
      await api.getChat(OWNER_USER_ID);
    } catch (err) {
      ownerReachable = false;
      problems.push(`can't reach the owner's chat (${(err as Error).message}) — drafts and alerts won't arrive; open the bot and press Start`);
    }
  } else {
    problems.push("OWNER_USER_ID is not set — drafts and alerts go nowhere");
  }

  if (voiceExampleCount() === 0) problems.push("no voice.json: replies use a generic style, not yours — run /setup");
  const knowledge = listFacts().length + listFaq().length;
  if (knowledge < 5) problems.push(`only ${knowledge} fact(s)/FAQ saved — the bot can't answer much about your work; run /setup`);

  kvSet("health", JSON.stringify(problems));
  for (const p of problems) console.error(`⚠️  ${p}`);

  // DM only when the list changed, so routine restarts stay quiet.
  const signature = problems.join("\n");
  if (ownerReachable && problems.length && signature !== kvGet("health_notified")) {
    await api
      .sendMessage(OWNER_USER_ID, `🩺 Started with problems:\n${problems.map((p) => `• ${p}`).join("\n")}`, {
        disable_notification: true,
      })
      .then(() => kvSet("health_notified", signature))
      .catch(() => undefined);
  }
  if (!problems.length) kvSet("health_notified", "");
}
