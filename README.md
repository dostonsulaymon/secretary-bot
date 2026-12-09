<div align="center">

# Secretary Bot

**An AI auto-responder for your personal Telegram account.**

When someone messages you, a bot connected via Telegram's Business (Secretary) Mode replies *as you* — in your voice, your language, and within your rules — powered by Google Gemini.

[![CI](https://github.com/dostonsulaymon/secretary-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/dostonsulaymon/secretary-bot/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![grammY](https://img.shields.io/badge/grammY-1.30-009688)](https://grammy.dev/)
[![Gemini](https://img.shields.io/badge/Gemini-3.8%20Flash-4285F4?logo=google&logoColor=white)](https://ai.google.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#license)

</div>

---

## Overview

Secretary Bot uses Telegram's [Business Mode](https://core.telegram.org/bots#business) (also called *Chat Automation* / *Secretary Mode*) to handle incoming messages on your behalf. Unlike a generic chatbot, it's built to sound like **you**: it reads from a small set of your real example messages, mirrors your tone and language, and respects boundaries you define — so replies feel personal, not robotic.

## Features

- 🧠 **Speaks in your voice** — few-shot examples from your own messages (`voice.json`, filled by `/setup`) teach it your tone, length, and style. The committed `voice.example.json` is never used as your voice: without a real `voice.json` the bot writes in a neutral short style and `/status` says so.
- 🧑‍🏫 **`/setup` interview** — 13 quick questions in your DM fill your facts, FAQ and real voice examples; applies from the next reply, no restart.
- ❓ **Asks you once** — when someone asks something your facts don't cover, the bot answers with a natural "let me check", asks you, turns your reply into a draft for them, and offers to save it as an FAQ so it never asks again.
- 👥 **Per-contact awareness** — set tone, gender, and rules per sender (casual with friends, "never quote a price" to clients).
- 🤝 **Learns relationships** — paste a real chat and it captures how you talk to *that specific person* (tone + example exchanges), so replies match each relationship.
- 🗣️ **Configure by chat** — DM the bot *"treat @ali as my client, he's a he"* or *"add a fact: I don't work weekends"* and it parses, confirms, and saves contacts **and facts** — no file editing, no restart.
- 📇 **Personal knowledge base** — answers from a facts/FAQ file, and refuses to invent personal details it doesn't know.
- 💬 **Coalesces double-texts** — rapid follow-ups ("bro", "u there?") are merged into one reply instead of firing one per message. The wait counts as part of the natural pacing gap.
- 👻 **Takeover-aware** — when you manually reply in a chat, the bot cancels its queued reply and stays out of that chat until it has been quiet for `TAKEOVER_HOURS` (default 2) — survives restarts. It never double-replies over you.
- 👁️ **Read receipts** — marks incoming messages as read when it "picks up the phone", right before the typing burst (needs the *Mark messages as read* right; degrades silently without it).
- 🌙 **Quiet hours** — during `QUIET_HOURS` replies shrink to one-line acknowledgements that promise nothing ("will get back to you tomorrow") instead of a 3 AM essay in your voice.
- 👋 **New-chat greetings** — a first-ever message from a chat gets a proper hello rather than a mid-conversation reply; restart-safe via `known_chats.json`.
- 📊 **Nightly digest** — once a day the bot DMs you: volume, who wrote, failures, times you took over, and any commitments it made under your name (prices quoted, promises made).
- ⌨️ **Human pacing** — bursty, bimodal timing: usually replies in seconds, but occasionally goes quiet for a minute or two like someone who stepped away, then a short "typing…" burst right before sending. Momentum-aware (rapid back-and-forth stays snappy).
- 🎙️ **Voice notes** — transcribes incoming voice messages (Uzbek/Russian/English) and replies to them like any text; a bundled local Whisper server (`scripts/whisper-server.py`) needs no API key. A voice note it can't transcribe is brought to you, never silently dropped.
- 🌍 **Language-matching** — replies in whatever language the sender writes in.
- 🏠 **Local or cloud** — run on Gemini, or fully offline on a local model via Ollama, or mix the two per job.
- 💬 **Per-chat memory that survives restarts** — history lives in SQLite (`data/secretary.db`); the model sees the last 20 pairs, and older messages are folded into a short per-contact summary ("I promised her the price list on Friday").
- ✋ **Approve before it speaks for you** — replies that quote prices, commit to a time, touch personal details, or answer an angry/urgent message are held and sent to your DMs with **Send / Edit / I'll answer** buttons plus **Shorter / Warmer / Hint** rewrites (`APPROVAL_MODE`). The check runs on the chat model with the recent conversation, and holds anything it can't read as a clear "not risky". Edit and Hint show you the new version before anything is sent.
- ⏰ **Nobody waits unnoticed** — held drafts and unanswered chats (a failed reply, a voice note it couldn't hear, a chat you took over and went quiet in) come back to you at 1h, 6h and 20h, before Telegram's 24h reply window closes. Waiting messages are stored in SQLite, so a restart loses nothing; messages that arrive hours late become drafts marked with their age instead of "fresh" replies.
- 🪞 **Learns from your own replies** — when you answer someone yourself, that exchange is kept; after 5, you get one tap to save them as examples of how you talk to that person.
- 🖼️ **Sees attachments** — photos, screenshots, PDFs, text files, videos and round video messages are passed to the model; stickers, locations and contacts become short text cues.
- 📅 **Real availability** — reads your calendar's secret iCal address and answers "are you free tomorrow?" from real busy blocks (titles stay private by default).
- 🎚️ **Who gets auto-replies** — per person: automatic, drafts only, or off. Say it in plain words ("drafts only for @mom") or tap **Manage Bot** inside any chat. Optional "auto-reply" tag (`DISCLOSURE`).
- 🧲 **Lead intake** — spots people asking about your work, finds out task, volume, budget and deadline one question at a time, and DMs you when a lead appears and when it's complete (`/leads`). A lead closes (and the questions stop) when you tap **Not a lead**, after two "not a client" checks in a row, or after 14 quiet days.
- 🗓️ **Meeting slots** — when someone wants to meet, the reply carries buttons with your real free times; they pick, you confirm with one tap, and they get a confirmation in your voice with a fixed line giving the exact time and time zone. The model never invents a time; an invitation with no free slots is held; slots on a late-approved draft are rechecked; an unconfirmed pick reminds you after an hour.
- 📨 **Follow-up nudges** — the nightly digest lists chats that went quiet after your last message with something still open (leads first), each with a ready nudge for you to send. Chats that simply ended are skipped. The digest opens with who is still waiting on you.
- ☑️ **Checklists as you** — "send @ali a checklist: colors, old logo, examples" sends a real Telegram checklist from your account, and you hear about every tick.
- 🤫 **Knows when not to answer** — a plain "rahmat", "ok" or sticker after a conversation wrapped up is read and left alone.
- 🙇 **Siz or sen** — per person (set in plain words, or learned from a pasted chat); strangers always get «siz»/«вы». Replies match the sender's script, Latin or Cyrillic.
- 🔢 **No invented numbers or links** — a reply with a price, amount, time, weekday or link that didn't come from the contact, your facts or `resources.json` is held for you, whatever the model thinks. Prices written as words ("ikki million") count too.
- 🔁 **Loop breaker** — past `MAX_AUTO_REPLIES_PER_HOUR` / `_PER_DAY` in one chat (another bot answering yours), replies there become drafts.
- ↪️ **Understands replies and forwards** — a forwarded post isn't treated as the contact's own words; a reply to an old message carries what it replied to.
- 🔗 **Content funnel** — `resources.json` (copy `resources.sample.json`) lists the links it may share; a `prefill` per Telegram chat link records which video brought each chat. Sunday's digest lists what strangers asked that week.
- 🩺 **Health** — a boot self-check (voice-note transcription, reaching your DM, real voice examples, facts) DMs you when something is off; `/status` shows it with uptime, last update, drafts waiting and today's Claude usage; `HEARTBEAT_URL` pings an uptime monitor every minute so you hear when it dies.
- 🔒 **Only your account** — the bot ignores any Telegram account that connects it as a secretary unless it's you (`OWNER_USER_ID`) or listed in `BUSINESS_ALLOWED_USER_IDS`, and tells you about the attempt.
- ⏳ **"Busy until…"** — `/busy filming until 18:00` makes replies give that real reason until then; `/free` ends it.
- 🔗 **`/link`** — add a shareable link (and the pre-filled text of its Telegram chat link) from your DM; no file editing.
- 🛡️ **Prompt-injection resistant** — anything a contact sends is treated as data; it won't reveal your notes, other chats, calendar or instructions.
- ✏️ **Edit- and delete-aware** — an edit before the reply changes what it answers; an edit after is noted for the next reply; a message deleted before the reply cancels it.
- ⏰ **Time-aware** — grounded with your real local date/time, so it never fabricates "what time is it?"
- 🔇 **No leaked reasoning** — Gemini's internal thinking is disabled and sanitized so only the final message is sent.
- 🛡️ **Safe by design** — never replies to your own messages, respects Telegram's 24-hour window, and notifies you instead of sending a broken reply on failure.

## How it works

```
Someone messages YOU ──▶ Telegram ──(business_message)──▶ Secretary Bot ──▶ Gemini
                                                                              │
          Their chat  ◀──(sendMessage with business_connection_id)───────────┘
```

The bot subscribes to Telegram's `business_connection` and `business_message` updates. For each incoming message it composes a prompt (persona + your voice examples + per-message context + recent history), calls Gemini, and sends the reply back into the chat **as you** via the `business_connection_id` parameter.

## Prerequisites

- **Node.js ≥ 18**
- A **Telegram bot token** — from [@BotFather](https://t.me/BotFather)
- **Business (Secretary) Mode enabled** on that bot in BotFather — see [step 1](#1-enable-business-mode-on-the-bot). Without it, Telegram won't deliver the `business_message` updates the bot depends on, and nothing will work.
- A **Google Gemini API key** — from [Google AI Studio](https://aistudio.google.com/apikey)

## Quick start

```bash
git clone https://github.com/dostonsulaymon/secretary-bot.git
cd secretary-bot
npm install
cp .env.example .env       # then fill in your values
npm run dev                # run from source
```

### 1. Enable Business Mode on the bot

In [@BotFather](https://t.me/BotFather): `/mybots` → select your bot → **Bot Settings** → **Business Mode** → **Enable**.

### 2. Connect the bot to your profile

In the Telegram app: **Settings → Telegram Business → Chatbots** *(or **Chat Automation** on some clients)* → enter `@yourbotusername`, and grant the **"Reply to messages"** permission.

You'll receive a confirmation DM: `✅ Secretary Mode active`.

### 3. Personalize it (recommended)

Three optional, gitignored files shape how the bot behaves. Each ships with a committed `*.example.json` template — copy and edit:

```bash
cp voice.example.json    voice.json      # how you talk
cp contacts.example.json contacts.json   # who you talk to
cp facts.example.json    facts.json      # what you know
```

- **`voice.json`** — paste **15–20 of your real Telegram replies** plus `style` hints. Examples teach tone far better than instructions; this is what makes replies sound like you.
- **`contacts.json`** — per-sender `tone`, `relationship`, and `notes`/rules, keyed by `chat_id` or `@username`. A `default` entry covers everyone else.
- **`facts.json`** — `facts` the bot may rely on and `faq` guidance. It answers from these and refuses to invent personal details beyond them.

Restart the bot after editing — these load once at startup.

> **Tip:** You don't have to edit `contacts.json` or `facts.json` by hand. Just **DM the bot** (from your owner account) in plain language — it confirms before saving, and changes apply with no restart:
> - **Contacts:** *"treat @ali as my client, formal, he's a he, never quote prices"* · *"who is @ali"* · *"list my contacts"* · *"forget @ali"*
> - **Teach a relationship:** *"this is my chat with @bekzod:"* then paste a real conversation → it learns the tone and saves up to 10 example exchanges for that person
> - **Facts:** *"add a fact: I don't work weekends"* · *"when someone asks for my email, tell them to message me here"* · *"what do you know about me"* · *"forget the fact about weekends"*
> - **Clear (asks to confirm):** *"clear all facts"* · *"clear all contacts"* · *"reset everything"*
>
> To tag someone without a public `@username`, use their numeric `chat_id` (the bot logs each sender's id when they message you).

## Configuration

All configuration lives in `.env` (see [`.env.example`](.env.example)):

| Variable | Required | Description |
|---|:---:|---|
| `TELEGRAM_BOT_TOKEN` | ✅ | Bot token from BotFather |
| `GEMINI_API_KEY` | ✅* | Google Gemini API key. *Not required if every job is routed to a local provider |
| `OWNER_USER_ID` | ✅ | Your numeric Telegram ID ([@userinfobot](https://t.me/userinfobot)) — used to notify you and to ignore your own messages |
| `SYSTEM_PROMPT` | ✅ | Base persona / instructions for the model |
| `OWNER_TIMEZONE` | — | IANA timezone for date/time grounding (default `Asia/Tashkent`) |
| `NATURAL_TYPING` | — | Show "typing…" and delay replies to feel human; `false` to reply instantly (default `true`) |
| `REPLY_COALESCE_MS` | — | Window (ms) to absorb double-texts into one reply; the wait counts as part of the natural gap. `0` disables (default `9000`) |
| `READ_RECEIPTS` | — | Mark incoming messages read when replying; needs the *Mark messages as read* right in Chat Automation (default `true`) |
| `QUIET_HOURS` | — | Owner-local window like `23:00-08:00` (may wrap midnight); replies become short no-commitment acknowledgements inside it |
| `DIGEST_HOUR` / `DIGEST_ENABLED` | — | Nightly activity digest to your DMs at this owner-local hour (default `21`, enabled) |
| `AI_PROVIDER` | — | `gemini` (default) or `ollama`. Sets all three jobs at once |
| `AI_PROVIDER_CHAT` / `_ADMIN` / `_TRANSCRIBE` | — | Override the provider per job — see [Model providers](#model-providers) |
| `GEMINI_MODEL` | — | Default `gemini-3.8-flash` (`gemini-2.5-flash` was shut down on 2026-12-01) |
| `APPROVAL_MODE` | — | `risky` (default): hold risky replies for your OK · `all`: approve every reply · `off`: send everything automatically |
| `LEARN_FROM_REPLIES` | — | Collect your manual replies as voice examples, saved only after you tap Save (default `true`) |
| `CALENDAR_ICS_URL` | — | Your calendar's *secret address in iCal format* (Google Calendar → Settings → your calendar). Read-only, no OAuth |
| `CALENDAR_SHOW_TITLES` | — | Let the model see event titles, not just busy/free (default `false`) |
| `DB_PATH` | — | SQLite file for history, connections, summaries and learned examples (default `data/secretary.db`) |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | — | Default `http://localhost:11434` / `gemma3:12b` |
| `OLLAMA_NUM_CTX` / `OLLAMA_KEEP_ALIVE` | — | Default `8192` / `30m` |
| `WHISPER_BASE_URL` / `WHISPER_MODEL` / `WHISPER_LANGUAGE` | — | Local speech-to-text, only for `AI_PROVIDER_TRANSCRIBE=whisper` (bundled server: `http://127.0.0.1:8090/v1`) |
| `BUSINESS_ALLOWED_USER_IDS` | — | Extra Telegram account ids (comma-separated) allowed to connect this bot as their secretary. `OWNER_USER_ID` is always allowed; everyone else is refused |
| `TAKEOVER_HOURS` | — | After you write in a chat, the bot stays out until it has been quiet this long (default `2`) |
| `MAX_AUTO_REPLIES_PER_HOUR` / `_PER_DAY` | — | Per-chat caps; past them replies become drafts (default `20` / `80`) |
| `HEARTBEAT_URL` | — | Uptime monitor ping URL, pinged every minute |

## Model providers

The bot runs on **Google Gemini** (cloud) by default, or a **local model via [Ollama](https://ollama.com)** — with no API key, no per-message cost, and no message ever leaving your machine.

Local support is opt-in and backwards-compatible: an existing `.env` with none of these variables set behaves exactly as it always did.

### Three jobs, chosen independently

The bot asks a model to do three different things, and local models are *not* equally good at all three. So each is routed separately:

| Job | What it does | Local viability |
|---|---|---|
| `chat` | The replies real people receive, sent as you | **Weakest.** Fine in English; unreliable in low-resource languages |
| `admin` | Parses your own DM commands into JSON | **Excellent.** Ollama constrains decoding with `format: "json"` |
| `transcribe` | Voice notes → text | **Not possible in Ollama** — needs whisper (see below) |

`AI_PROVIDER` sets all three; `AI_PROVIDER_CHAT`, `AI_PROVIDER_ADMIN` and `AI_PROVIDER_TRANSCRIBE` override individually. That is what makes the useful hybrid possible:

```env
# Gemini writes the replies people actually read;
# the local model handles your admin commands for free.
AI_PROVIDER=gemini
AI_PROVIDER_ADMIN=ollama
```

### Quick start — fully local

```bash
curl -fsSL https://ollama.com/install.sh | sh   # if you don't have it
ollama pull gemma3:12b
```

```env
AI_PROVIDER=ollama
OLLAMA_MODEL=gemma3:12b
AI_PROVIDER_TRANSCRIBE=whisper    # or =gemini, or drop voice-note support
```

Then check it before letting it near a real chat:

```bash
npx ts-node scripts/dry-run.ts "salom, qalesan?" -n 3
```

### Choosing a model

Two things matter far more than benchmark scores: **your VRAM**, and **the languages you actually get messaged in**.

| Model | Size | Notes |
|---|---|---|
| `gemma3:12b` | ~8 GB | **Recommended starting point.** Shares Gemini's 262k tokenizer and is trained for 140+ languages. Clearly the best of the four tested at Uzbek, and excellent at English |
| `mistral-nemo:12b` | ~7 GB | Good casual English tone, fits comfortably in 12 GB VRAM |
| `qwen2.5:14b` | ~9 GB | The most precise at `admin` JSON parsing (gemma3 mis-fills the `match` field when deleting facts); notably weaker at conversational non-English |
| `gemma3:27b` / `qwen2.5:32b` | 17 GB+ | Noticeably better, but needs 24 GB+ VRAM to stay on the GPU |

> **Fit the model in VRAM.** On a 12 GB card a ~9 GB model spills to CPU and slows to a crawl, while a ~7–8 GB one stays fully resident. `ollama ps` shows the CPU/GPU split. `OLLAMA_KEEP_ALIVE` keeps it loaded between messages — a cold load costs 5–15s, enough to blow through the natural-pacing gap.

### ⚠️ Honest limitations of local chat

Measured on a 12 GB RTX 3080 Ti, not extrapolated from benchmarks:

- **Low-resource languages are the real ceiling.** For Uzbek, 12–14B models produced grammatically broken output that no owner would want sent under their own name. Gemini handled the same prompts cleanly. If you're messaged in a low-resource language, **keep `chat` on Gemini** and route only `admin` locally.
- **Language matching degrades.** Small models over-index on the few-shot examples in `voice.json` and reply in *that* language regardless of what the sender wrote — e.g. answering a Russian message in Uzbek. Adding an explicit language directive helps but does not fix it.
- **Test with `-n 3` or more.** Replies are sampled at temperature 0.85. During development a single lucky sample made a model look far better than repeated runs showed it to be.
- **Reasoning models leak.** Qwen3 and DeepSeek-R1 distills emit `<think>` blocks. The bot sets `think: false` and strips the tags in `sanitizeReply()`, but a non-reasoning model is one less thing to go wrong.

English-only? Local is genuinely viable. Otherwise treat it as a cost-saver for `admin`, not a drop-in replacement for `chat`.

### Voice notes on a local stack

Ollama serves text and vision models only — it has **no** speech-to-text. The repo ships a small local server, `scripts/whisper-server.py` (needs `pip install openai-whisper`; uses the GPU when available, `large-v3-turbo` by default), which `ecosystem.config.js` runs as `secretary-whisper` on `127.0.0.1:8090`:

```env
AI_PROVIDER_TRANSCRIBE=whisper
WHISPER_BASE_URL=http://127.0.0.1:8090/v1
```

Whisper never detects Uzbek on its own (it hears Turkish or Persian), so the bundled server transcribes as Uzbek unless Russian or English is clearly detected, and the transcript reaches the model marked as auto-transcribed. Or run any other server exposing the OpenAI-compatible `/v1/audio/transcriptions` endpoint ([whisper.cpp](https://github.com/ggerganov/whisper.cpp), [faster-whisper-server](https://github.com/fedirz/faster-whisper-server), [Speaches](https://github.com/speaches-ai/speaches), LocalAI):

```env
AI_PROVIDER_TRANSCRIBE=whisper
WHISPER_BASE_URL=http://localhost:8080/v1
WHISPER_MODEL=whisper-1
WHISPER_LANGUAGE=uz      # optional; pinning helps a lot on short clips
```

Set `AI_PROVIDER_TRANSCRIBE=gemini` to keep cloud transcription while everything else stays local. If it's left on `ollama`, the bot warns at startup and voice notes fail loudly rather than being silently dropped.


## Production

Build and run under [pm2](https://pm2.keymetrics.io/):

```bash
npm run build
pm2 start ecosystem.config.js
pm2 save && pm2 startup     # survive reboots
pm2 logs secretary-bot
```

`ecosystem.config.js` also starts `secretary-whisper`, the local voice-note server (see [Voice notes on a local stack](#voice-notes-on-a-local-stack)); remove that entry if you transcribe with Gemini.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Run from source via `ts-node` |
| `npm run typecheck` | Type-check without emitting (`tsc --noEmit`) |
| `npm run build` | Compile `src/` → `dist/` |
| `npm start` | Run the compiled build |
| `npx ts-node scripts/dry-run.ts "<msg>"` | Preview a reply without Telegram — see [Model providers](#model-providers) |
| `npx ts-node scripts/transcribe-test.ts <audio>` | Check voice transcription against a local file |
| `npx ts-node scripts/eval.ts [-n 2]` | Replay `evals/cases.json` through the real prompt and model; run after any prompt or model change (spends API calls) |

## Project structure

```
src/
├── index.ts              # entry point, bot setup, allowed_updates
├── handlers/
│   ├── business.ts       # business_connection + business_message (the core auto-responder)
│   ├── direct.ts         # routes owner DMs to admin; canned reply for everyone else
│   ├── admin.ts          # owner control panel — manage contacts by chatting with the bot
│   ├── approval.ts       # risky-reply classifier + Send / Edit / I'll answer drafts
│   ├── learn.ts          # learn voice examples from your own manual replies
│   └── digest.ts         # nightly "what did my secretary do today?" report
├── ai/
│   ├── index.ts          # provider routing (chat / admin / transcribe)
│   ├── gemini.ts         # Gemini API backend
│   ├── ollama.ts         # local backend via Ollama /api/chat
│   ├── whisper.ts        # local speech-to-text (/v1/audio/transcriptions)
│   └── shared.ts         # retry, reasoning-leak sanitiser, media type
├── profile/
│   ├── voice.ts          # persona + style + voice examples → system prompt
│   ├── contacts.ts       # per-sender tone & rules lookup (by chat_id / @username)
│   ├── facts.ts          # facts/FAQ knowledge base + anti-hallucination guard
│   ├── schedule.ts       # quiet hours in the owner's timezone
│   ├── memory.ts         # rolling per-contact summary of older messages
│   └── calendar.ts       # busy/free from your calendar's iCal feed
└── store/
    ├── db.ts             # SQLite (node:sqlite) schema — data/secretary.db
    ├── sessions.ts       # per-chat conversation history (SQLite)
    ├── connections.ts    # business connections + rights, restart-safe
    ├── knownChats.ts     # persisted set of chats we've talked to (restart-safe greetings)
    └── activity.ts       # append-only daily activity log (feeds the digest)
```

## Limitations

- **Node 22+** — uses the built-in `node:sqlite` (prints an ExperimentalWarning) and `@google/genai` v3, which both need Node 22.
- **Drafts survive restarts** — they're stored in SQLite and re-sent to you when the bot boots.
- **Media** — attachments over 15 MB are mentioned by name only. On Ollama only images reach vision models (e.g. gemma3); video/PDF need Gemini.
- **Single instance** — long polling does not support multiple instances on the same token.
- **Local chat quality** — local models are markedly weaker at low-resource languages; see [honest limitations](#️-honest-limitations-of-local-chat).

## Roadmap

- [x] Voice personalization via few-shot examples
- [x] Per-contact awareness (tone & rules per sender)
- [x] A personal facts / FAQ knowledge base
- [x] Interactive owner control — manage contacts by DMing the bot
- [x] Local model support (Ollama + whisper)
- [x] Draft-approval mode for risky replies
- [x] Persistent memory (SQLite) + per-contact summaries
- [x] Learn from your own replies
- [x] Photos, documents and video notes
- [x] Calendar-aware availability
- [x] `/setup` interview, ask-once FAQ loop, draft rewrites
- [x] Reminders for held drafts and unanswered chats; restart-safe inbox

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening a PR. Found a security issue? See [SECURITY.md](SECURITY.md) — report it privately, not as a public issue.

## License

[MIT](LICENSE) © Doston Sulaymon
