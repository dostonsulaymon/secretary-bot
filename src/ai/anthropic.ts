import Anthropic from "@anthropic-ai/sdk";
import type { Message } from "../store/sessions";
import { sanitizeReply, type MediaPart } from "./shared";
import { kvGet, kvSet } from "../store/db";
import { localDay } from "../store/activity";

/** Today's token use (owner-local day), for /status. */
export function tokensToday(): { in: number; out: number; calls: number } {
  return JSON.parse(kvGet(`tokens:${localDay()}`) ?? '{"in":0,"out":0,"calls":0}');
}

function recordUsage(u: { input_tokens?: number | null; output_tokens?: number | null }): void {
  const t = tokensToday();
  kvSet(`tokens:${localDay()}`, JSON.stringify({ in: t.in + (u.input_tokens ?? 0), out: t.out + (u.output_tokens ?? 0), calls: t.calls + 1 }));
}

/**
 * Claude backend. In an Uzbek/Russian bake-off on the production prompt it wrote the
 * most natural replies of every model tried and was the only family that followed the
 * "you don't know this person" contact rule. Claude has no audio input, so voice notes
 * still go to Gemini or whisper.
 *
 * Credentials: ANTHROPIC_API_KEY (the SDK reads it itself). Model: CLAUDE_MODEL.
 */

const MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5";

// Short chat replies don't need deep thinking; low effort keeps them at ~1–3 s.
const EFFORT = "low" as const;

let client: Anthropic | undefined;
function claude(): Anthropic {
  // maxRetries covers 429/5xx/overloaded, so no withRetry wrapper here.
  if (!client) client = new Anthropic({ maxRetries: 3, timeout: 60_000 });
  return client;
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function mediaBlocks(media: MediaPart[]): Anthropic.Beta.BetaContentBlockParam[] {
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const m of media) {
    if (IMAGE_TYPES.has(m.mimeType)) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: m.mimeType as "image/jpeg", data: m.data },
      });
    } else if (m.mimeType === "application/pdf") {
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: m.data } });
    }
    // Video and other types: the text stand-in ("[sent a video]") already describes them.
  }
  return blocks;
}

async function ask(
  system: string,
  messages: Anthropic.Beta.BetaMessageParam[],
  maxTokens: number,
): Promise<string> {
  const response = await claude().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort: EFFORT },
    // On a safety decline the API re-runs the request on a fallback model itself.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  recordUsage(response.usage);
  if (response.stop_reason === "refusal") {
    throw new Error(`Claude declined (${response.stop_details?.category ?? "no category"})`);
  }
  return response.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}

export async function generateReply(
  systemPrompt: string,
  history: Message[],
  userMessage: string,
  media: MediaPart[] = [],
): Promise<string> {
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m) => ({
    role: m.role === "model" ? "assistant" : "user",
    content: m.content,
  }));
  messages.push({ role: "user", content: [...mediaBlocks(media), { type: "text", text: userMessage }] });

  const text = sanitizeReply(await ask(systemPrompt, messages, 2048));
  if (!text) throw new Error("Claude returned an empty response");
  return text;
}

/**
 * Some models think aloud before the object ("Today is Wednesday, so … {…}") even when
 * told not to. The callers JSON.parse what they get, and the risk check holds a reply it
 * can't parse, so the object is cut out here: the one the reply ends with. Anything
 * quoted earlier in the prose (a contact's text can contain braces) is skipped, because
 * a slice from there to the end is not valid JSON.
 */
export function extractJsonObject(text: string): string {
  const t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const end = t.lastIndexOf("}");
  for (let start = t.indexOf("{"); start !== -1 && start < end; start = t.indexOf("{", start + 1)) {
    const candidate = t.slice(start, end + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // not the start of the object; try the next brace
    }
  }
  return t;
}

export async function generateJson(systemPrompt: string, userMessage: string): Promise<string> {
  return extractJsonObject(await askJson(systemPrompt, userMessage));
}

function askJson(systemPrompt: string, userMessage: string): Promise<string> {
  return ask(`${systemPrompt}\n\nRespond with the JSON object only — no prose, no code fences.`, [
    { role: "user", content: userMessage },
  ], 2048);
}

export async function checkReachable(): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("⚠️  A Claude provider is selected but ANTHROPIC_API_KEY is not set.");
    return;
  }
  console.log(`Claude ready (model: ${MODEL}, effort: ${EFFORT})`);
}
