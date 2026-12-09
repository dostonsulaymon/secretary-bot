/**
 * Provider-agnostic helpers shared by every AI backend.
 */

// Transient failures worth retrying: rate limits, overload, gateway/availability blips.
// Ollama adds its own: a cold model load can time out or EOF before the server is ready.
const RETRYABLE = /\b(429|500|502|503|504)\b|overloaded|unavailable|timeout|ECONNRESET|EOF|fetch failed/i;

/**
 * Retry a model call on transient errors with exponential backoff + jitter.
 * Non-transient errors (bad API key, safety blocks, unknown model) fail fast.
 */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const message = err instanceof Error ? err.message : String(err);
      if (i === attempts - 1 || !RETRYABLE.test(message)) throw err;
      const delayMs = 500 * 2 ** i + Math.random() * 250;
      console.warn(`Transient model error (attempt ${i + 1}/${attempts}), retrying in ${Math.round(delayMs)}ms`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

/**
 * Defensive cleanup in case a model emits its reasoning instead of just the message.
 * Two shapes are stripped:
 *   1. `<think>…</think>` blocks — how local reasoning models (qwen3, DeepSeek-R1
 *      distills) emit chain-of-thought. Ollama's `think: false` suppresses this on
 *      models that support the flag, but plenty ignore it, so we strip it anyway.
 *   2. Leading labels like "THOUGHT:", "REASONING:", "FINAL ANSWER:".
 */
export function sanitizeReply(raw: string): string {
  // Drop complete reasoning blocks, plus an unterminated one (truncated output). Claude
  // Opus 5.5 was seen prefixing a reply with "<analysis>…</analysis>" in the 2026-12-09 eval.
  let text = raw
    .replace(/<(think|thinking|reasoning|analysis|scratchpad|reflection|reflect|plan|notes|thought)>[\s\S]*?<\/\1>/gi, "")
    .replace(/^[\s\S]*?<\/(?:think|thinking|reasoning|analysis|scratchpad|reflection|reflect|plan|notes|thought)>/i, "")
    .replace(/<(?:think|thinking|reasoning|analysis|scratchpad|reflection|reflect|plan|notes|thought)>[\s\S]*$/i, "")
    .trim();

  const labels = /^(thought|thinking|reasoning|analysis|final answer|answer|response)\s*:/i;
  const lines = text.split("\n");
  while (lines.length > 0 && labels.test(lines[0]!.trim())) {
    lines.shift();
  }
  // A stray leading ":" or "!" (seen from Claude Opus 5.5, roughly 1 reply in 10) reads as a glitch.
  return lines.join("\n").trim().replace(/^[:!,;]+\s*/, "");
}

/** An attachment passed inline to the model alongside the message text. */
export interface MediaPart {
  mimeType: string;
  /** base64-encoded bytes */
  data: string;
}
