import { GoogleGenAI, ThinkingLevel, type Content, type ThinkingConfig } from "@google/genai";
import type { Message } from "../store/sessions";
import { withRetry, sanitizeReply, type MediaPart } from "./shared";

// gemini-2.5-flash was shut down on 2026-12-01 (Google now silently routes it to
// gemini-3.5-flash-lite), so the default must name a live model explicitly.
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";

// The client is built on first use, not at import time: a fully-local install
// (AI_PROVIDER=ollama) must be able to boot with no GEMINI_API_KEY at all.
let client: GoogleGenAI | undefined;

function genAI(): GoogleGenAI {
  if (!client) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not set in the environment");
    }
    client = new GoogleGenAI({ apiKey });
  }
  return client;
}

// Gemini 3.x models take a thinking *level*; 2.x took a token budget. Keep thinking
// as low as the model allows so chain-of-thought can't leak into a sent message.
const THINKING: ThinkingConfig = /^(models\/)?gemini-2\./.test(MODEL)
  ? { thinkingBudget: 0 }
  : { thinkingLevel: ThinkingLevel.MINIMAL };

/**
 * Generate a reply as the owner.
 *
 * @param history     prior conversation (must alternate user/model, starting with user)
 * @param userMessage the new incoming message
 * @param media       optional inline attachments (photo, document, …) sent with the message
 * @throws if the API errors or returns an empty response — callers must catch.
 */
export async function generateReply(
  systemPrompt: string,
  history: Message[],
  userMessage: string,
  media: MediaPart[] = [],
): Promise<string> {
  const contents: Content[] = history.map((m) => ({
    role: m.role,
    parts: [{ text: m.content }],
  }));
  contents.push({
    role: "user",
    parts: [...media.map((m) => ({ inlineData: { mimeType: m.mimeType, data: m.data } })), { text: userMessage }],
  });

  const result = await withRetry(() =>
    genAI().models.generateContent({
      model: MODEL,
      contents,
      config: { systemInstruction: systemPrompt, temperature: 0.85, thinkingConfig: THINKING },
    }),
  );

  const text = sanitizeReply(result.text ?? "");
  if (!text) {
    throw new Error("Gemini returned an empty response");
  }
  return text;
}

/**
 * Transcribe an audio clip (e.g. a Telegram voice note) with Gemini's native audio support.
 * Returns the verbatim transcription in its original language, or "" if there's no speech.
 */
export async function transcribeAudio(base64Audio: string, mimeType: string): Promise<string> {
  const result = await withRetry(() =>
    genAI().models.generateContent({
      model: MODEL,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { data: base64Audio, mimeType } },
            {
              text:
                "Transcribe this voice message verbatim, in its ORIGINAL language — do not translate. " +
                "The speaker most likely uses Uzbek, Russian, or English (possibly mixed). " +
                "Write Uzbek in Latin script (the way people text: \"qanaqasan\", not Cyrillic). " +
                "Output only the transcription text — no preamble, no quotes. " +
                "If there is no intelligible speech, output nothing.",
            },
          ],
        },
      ],
      config: { temperature: 0, thinkingConfig: THINKING },
    }),
  );
  return (result.text ?? "").trim();
}

/**
 * Structured-output call for internal tasks (e.g. parsing the owner's commands).
 * Forces JSON output and keeps thinking minimal. Returns the raw JSON string.
 */
export async function generateJson(systemPrompt: string, userMessage: string): Promise<string> {
  const result = await withRetry(() =>
    genAI().models.generateContent({
      model: MODEL,
      contents: userMessage,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0,
        responseMimeType: "application/json",
        thinkingConfig: THINKING,
      },
    }),
  );
  return result.text ?? "";
}
