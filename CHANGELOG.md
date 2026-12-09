# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] — 2026-12-09 five upgrades

### Added
- **Bursts**: a reply can go out as two or three short messages with typing in between (`[[NEXT]]`, `BURST_REPLIES`).
- **Promise tracker**: promises made from the owner's account (by the bot or by hand) are recorded, pinged 30 minutes before they're due, listed each morning, shown to the model, and closed when kept (`/promises`, `PROMISES_ENABLED`, `PROMISE_HOUR`).
- **Urgent wake-up**: a real emergency is held, rings the owner through quiet hours and comes back after 10 minutes.
- **Tasks**: `/task @user find out his budget and deadline` — the goal rides along in that chat until it is met, each new message is judged against it, and the result is DM'd to the owner (`/tasks`, `TASKS_ENABLED`, `TASK_DAYS`). The idea comes from agents that hold an ongoing responsibility between conversations.
- **Catch me up**: `/brief @user` or the Manage Bot panel button gives a handover of a chat the bot has been answering.
- **Voice import**: learn voice and per-person examples from a Telegram Desktop JSON export, sent to the bot or via `scripts/import-export.ts`, with a preview before saving.
- `npm run verify` — the offline pipeline check (fake Telegram, model and calendar) now lives in the repo as `scripts/verify.ts`.
- `scripts/eval-judges.ts` + `evals/judges.json` — real-model accuracy check for the urgency and promise judgements.

### Changed
- Claude JSON calls accept a reply that reasons in prose before the object (Sonnet 5.5 does this); the object the reply ends with is used.
- README rewritten: what the bot does and what it will not do, a safe first try, privacy and disclosure sections, an illustration and a flow diagram; claims the code can't guarantee were removed and stale setup steps fixed.
- In quiet hours every DM to the owner is silent except an urgent draft; urgency is judged before the night gap and for replies held by a fixed rule.
- Each bubble of a burst counts toward the per-chat cap; the Send button no longer blocks other updates while a burst is typed.
- Chats set to `off`: edited messages are ignored and a reply already waiting is dropped.
- A fresh clone no longer answers as the author: `facts.example.json` and `contacts.example.json` are format samples the bot never reads (it starts with empty notes), the name comes from the optional `OWNER_NAME` (the reply to people who write to the bot itself, how added facts are phrased), `LEAD_TOPIC` has no default (unset, any paid work counts), and the `/setup` questions, the weekly "what strangers asked" prompt and the `SYSTEM_PROMPT` sample no longer describe him.

### Security
- Voice import: general examples keep only the owner's own short lines; a file belonging to another account is refused; stored text is single-line; the preview shows every line that will be saved.
- Urgent alerts have a sound budget (per chat and per night), so alarming messages can't be used to wake the owner repeatedly.
- A promise is recorded only when the owner-side text contains the words that make it; promise notes reach the model as quoted records, and old ones stop steering replies.
- Catch-me-up summaries mark contact claims as claims and never advise paying or opening links on a contact's word.

### Fixed (found by review before release)
- A night emergency in a chat the owner had written in within the last two hours was never judged; one that the model answered with nothing, or that hit a model error, produced no alert.
- A short Telegram outage used up the sound budget before any alert arrived; a failed Send left a pending draft with no buttons.
- Promises were dropped when the model quoted the owner with a different apostrophe (oʻ / o'); "call at 5" and "call at 6" counted as one promise.
- An emergency from a drafts-only contact, a late message or a capped chat did not ring; a follow-up message dropped the urgent flag.
- A burst that failed part-way told nobody; history could be out of order when the owner wrote mid-burst.
- Duplicate promises, promises from night acknowledgements and slot offers, "Tomorrow" overwriting the promised date, two-word promises ("ertaga yuboraman") never checked.
- `[[NEXT]]` could appear in follow-up nudges; token variants and stray control tokens are now split or held.

## [Unreleased] — 2026-12-09 review round

### Security
- Only `OWNER_USER_ID` and `BUSINESS_ALLOWED_USER_IDS` may connect the bot as their secretary; anyone else is refused and the owner is told.
- The risk check fails closed (only a boolean `false` sends), sees the last 6 turns, and runs on the chat model instead of the local admin model.
- `inventedNumbers()` now covers Cyrillic Uzbek, Russian teens, halves (yarim/полтора), "в три" clock times and tomorrow/tonight words; short units match whole words only. `inventedLinks()` also catches bare domains and @handles.
- After Edit, a `/command` cancels the edit instead of being sent to the contact; edited text is previewed with buttons before sending.

### Added
- Local voice-note transcription: `scripts/whisper-server.py` (openai-whisper, GPU) as pm2 app `secretary-whisper`; defaults to Uzbek, which Whisper never detects.
- Boot self-check (`src/health.ts`) shown in `/status` and DM'd when it changes.
- Restart-safe waiting list (`kv unanswered:*`), `recoverInbox()` on boot, and watchdogs that re-raise held drafts and unanswered chats at 1h/6h/20h, with a "Draft a reply" button.
- Late messages (>30 min old) and recovered ones become drafts marked with their age; history turns carry a date stamp after long pauses.
- Draft buttons: Shorter, Warmer, Hint; the draft DM shows the last 3 messages.
- Ask-once loop (`[[ASK: …]]` → owner answers by replying → draft → Save as FAQ).
- `/setup` interview (facts, FAQ, real voice examples), `/busy … until HH:MM` / `/free`, `/link`.
- Lead closing (button, two misses, 14 idle days) and a cap on detail questions.
- Booking: no-slot invitations are held, slots rechecked at send, fixed time + zone line in confirmations, pick stored in history, reminder after 1h unconfirmed.
- Digest covers everything since the last one, fires late if the bot was down at the hour, and opens with who is still waiting.

### Changed
- `voice.json` is the only voice source (the example file is no longer used as the owner's voice) and is re-read on change; `resources.json` too.
- Every owner message in a chat is stored in history (media as stand-ins); same-role rows are merged.
- A person's chat-id and @username contact entries are merged on lookup.
- `[[NONE]]` on a question or a first message is retried once; follow-up nudges skip finished chats and list leads first.
- Night replies wait 3–12 min; owner DMs are silent during quiet hours. Admin confirmations expire after 10 min.

## [Unreleased]

### Added
- **Local model support.** `AI_PROVIDER` selects `gemini` (default) or `ollama`, with
  `AI_PROVIDER_CHAT` / `_ADMIN` / `_TRANSCRIBE` overriding per job so cloud and local can be mixed.
- `src/ai/ollama.ts` — Ollama backend over the native `/api/chat` endpoint (`think: false`,
  `format: "json"`, `keep_alive`).
- `src/ai/whisper.ts` — local speech-to-text via the OpenAI-compatible
  `/v1/audio/transcriptions` endpoint, since Ollama has no audio support.
- `scripts/dry-run.ts` — preview replies and compare models without sending to Telegram.
- `GEMINI_MODEL`, and `OWNER_TIMEZONE` in `.env.example` (previously documented but missing).

### Changed
- `sanitizeReply()` now also strips `<think>…</think>` blocks emitted by local reasoning models.
- The Gemini API key is validated on first use rather than at import, so a fully-local
  install can boot without one. `reportProviders()` warns at startup instead.
- `withRetry` / `sanitizeReply` moved to `src/ai/shared.ts` and are shared by all providers.

### Notes
- Local models are not a drop-in replacement for Gemini on non-English chat — see the
  measured limitations in the README before switching `chat` to a local model.

## [Unreleased]

### Added
- Voice personalization via few-shot examples (`voice.json`).
- Per-contact awareness — tone, gender, and rules per sender (`contacts.json`).
- Paste-to-learn: extract relationship, tone, and example exchanges from a pasted conversation.
- Personal facts / FAQ knowledge base (`facts.json`) with an anti-hallucination guard.
- Interactive owner control panel — manage contacts and facts by DMing the bot (natural language), including bulk clear with confirmation.
- Human reply pacing — bursty, momentum-aware typing delays.
- Real-time date/time grounding per message.
- Retry with backoff on transient Gemini errors.
- Direct handling of `/start` and `/help` (no wasted API calls).

### Changed
- First-person persona so the bot replies *as* the owner rather than as a third-party assistant.

### Fixed
- Gemini 2.5 Flash "thinking" leaking into replies (disabled + sanitized).

[Unreleased]: https://github.com/dostonsulaymon/secretary-bot/commits/main
