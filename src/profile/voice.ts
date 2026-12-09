import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { writeJsonAtomic } from "../store/files";

/**
 * Voice profile = few-shot examples + light style hints that teach the model
 * how the owner actually writes. Read from voice.json only — never from
 * voice.example.json: its invented English lines would be presented to the model
 * as "how you actually reply". Re-read when the file changes, so /setup and saved
 * examples apply without a restart.
 */

export interface VoiceExample {
  incoming: string;
  reply: string;
}

export interface VoiceStyle {
  length?: string;
  emoji?: string;
  capitalization?: string;
  languages?: string[];
}

interface VoiceProfile {
  style?: VoiceStyle;
  examples?: VoiceExample[];
}

const VOICE_PATH = join(process.cwd(), "voice.json");
// Cap so a long-running bot doesn't grow the prompt without bound; newest examples win.
export const MAX_VOICE_EXAMPLES = 25;
let cached: { mtime: number; profile: VoiceProfile } | undefined;

function loadVoiceProfile(): VoiceProfile {
  if (!existsSync(VOICE_PATH)) return {};
  const mtime = statSync(VOICE_PATH).mtimeMs;
  if (cached?.mtime === mtime) return cached.profile;
  let profile: VoiceProfile;
  try {
    profile = JSON.parse(readFileSync(VOICE_PATH, "utf8")) as VoiceProfile;
  } catch (err) {
    throw new Error(`voice.json exists but is not valid JSON (${(err as Error).message}). Fix it, then restart.`);
  }
  cached = { mtime, profile };
  return profile;
}

/** True when real examples of the owner's writing are loaded (for /status and boot checks). */
export function voiceExampleCount(): number {
  return loadVoiceProfile().examples?.length ?? 0;
}

/** Add real exchanges to the general voice (from /setup or a saved hand-written reply). */
export function addVoiceExamples(examples: VoiceExample[], style?: VoiceStyle): number {
  const profile = loadVoiceProfile();
  const merged = [...(profile.examples ?? []), ...examples].slice(-MAX_VOICE_EXAMPLES);
  writeJsonAtomic("voice", { ...profile, style: { ...profile.style, ...style }, examples: merged });
  cached = undefined;
  return merged.length;
}

function renderStyle(style: VoiceStyle): string | null {
  const lines: string[] = [];
  if (style.length) lines.push(`- Length: ${style.length}`);
  if (style.emoji) lines.push(`- Emoji: ${style.emoji}`);
  if (style.capitalization) lines.push(`- Capitalization: ${style.capitalization}`);
  if (style.languages?.length) {
    lines.push(`- Reply in the sender's language (you know: ${style.languages.join(", ")}).`);
  }
  return lines.length ? `How you write:\n${lines.join("\n")}` : null;
}

function renderExamples(examples: VoiceExample[]): string {
  const rendered = examples
    // Imported examples carry only the owner's side: other people's words stay out of a
    // prompt that is used with everyone.
    .map((ex, i) => `Example ${i + 1}:\n${ex.incoming ? `Them: ${ex.incoming}\n` : ""}You: ${ex.reply}`)
    .join("\n\n");
  return (
    "Below are real examples of how you actually reply. Mirror this voice — the wording, " +
    "length, punctuation, capitalization, and tone. Do NOT copy them verbatim or reuse their " +
    "content; only match the style.\n\n" +
    rendered
  );
}

/** Compose the final system instruction: base persona + style hints + voice examples. */
export function buildSystemPrompt(basePrompt: string): string {
  const profile = loadVoiceProfile();
  const sections: string[] = [basePrompt.trim()];

  const styleBlock = profile.style ? renderStyle(profile.style) : null;
  sections.push(styleBlock ?? "How you write: short, casual texts like a real person on Telegram, usually one or two sentences.");

  if (profile.examples?.length) {
    sections.push(renderExamples(profile.examples));
  }

  // The examples above are the strongest signal in the prompt, so a weak model copies
  // their *language* as well as their style — answering an Uzbek message in English
  // because the samples happen to be English. Restating the rule after them (recency)
  // measurably reduces that. Local models need this; Gemini mostly doesn't.
  sections.push(
    "LANGUAGE RULE — this overrides the examples above: reply in the SAME language the " +
      "sender just used. The examples show tone and length only, never which language to " +
      "use. If they write Uzbek, reply Uzbek; Russian, reply Russian; English, reply English. " +
      "Match their script too: Uzbek in Cyrillic gets Cyrillic back, Uzbek in Latin gets Latin.",
  );

  sections.push(
    "Output ONLY the message you would send — no preamble, no explanations, no reasoning, " +
      "and never a label like 'THOUGHT:' or 'Answer:'. Just the message text, exactly as you'd type it.",
  );

  return sections.join("\n\n");
}
