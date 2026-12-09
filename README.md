<div align="center">

# Secretary Bot

### A self-hosted bot that answers your personal Telegram as you, and asks you first when it matters.

Secretary Bot connects to your own Telegram account through Telegram Business. Small talk and questions your notes cover, it answers in your style. Prices, promises and anything personal come to you as a draft to approve. An emergency gets no reply; you get an alert. It is open source and runs on your own machine, with Claude, Gemini or a local model.

Official Bot API (Telegram Business connection), not a userbot: it does not log in as you and holds no session for your account.

[![CI](https://github.com/dostonsulaymon/secretary-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/dostonsulaymon/secretary-bot/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![grammY](https://img.shields.io/badge/grammY-Business%20Mode-009688)](https://grammy.dev/)
[![Models](https://img.shields.io/badge/models-Claude%20%C2%B7%20Gemini%20%C2%B7%20Ollama-8A2BE2)](#model-providers)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#license)

<img src="docs/demo.svg" alt="Left: a chat in Uzbek where the bot answers as you in two short messages, and a price question gets no answer yet. Right: your private chat with the bot, with a held draft that quotes a price and has Send / Edit buttons, a promise reminder, and an urgent alert." width="860">

<sub>Illustration of the two sides: what your contact sees, and what lands in your DM. The chat is in Uzbek; the grey lines are translations.</sub>

[Why it's different](#why-its-different) · [A day with it](#a-day-with-it) · [What it will not do](#what-it-will-not-do) · [Features](#features) · [Quick start](#quick-start) · [Model providers](#model-providers) · [Privacy](#privacy)

</div>

**Oʻzbekcha.** Bu bot Telegramdagi shaxsiy yozishmalaringizga sizning nomingizdan, oʻzingiz yozgandek javob beradi; narx, vaʼda yoki shaxsiy gap chiqsa, avval sizdan soʻraydi. Ishlashi uchun doim yoniq turadigan kompyuter kerak.

---

## Why it's different

The rule it is built on: answer alone only when the reply commits you to nothing, and show you everything else first.

| It does | How |
|---|---|
| **It sounds like you** | It learns from your real chats (export them from Telegram and send the file), and when you answer someone yourself it offers to keep those exchanges as examples. It is told to use «siz» with strangers and «sen» with the friends you marked, and to match the sender's script, Latin or Cyrillic. |
| **It asks before it commits you** | A price, a date, a promise or anything personal becomes a draft in your DM with **Send / Edit / I'll answer**. A number or link that is not in their message or your notes is held by a code check, whatever the model says. |
| **It texts like a person** | Pauses, a "typing…" burst, two short messages instead of a paragraph, and silence after a plain "rahmat". In quiet hours it waits a few minutes before answering. |
| **It keeps track of what you promised** | "Ertaga yuboraman", said by the bot or by you, goes on a list. You get a morning list, a ping 30 minutes before a promise that has a time, and `/promises` shows what is open. |
| **Quiet hours** | Set `QUIET_HOURS` and a late message gets one short line that promises nothing, a few minutes later. What the bot sends you during those hours arrives without sound. The one exception is an emergency, which comes with sound. |
| **You can hand it a job** | `/task @aziz find out his budget and deadline`. It works that into the chat, one natural question at a time, and sends you the answer. It can't write first, so a task moves when the other person writes. |
| **A summary before you step back in** | **Catch me up** gives you up to five lines on what was said in your name and what is still open. |

## A day with it

| Time | What happens |
|---|---|
| **09:00** | *On your plate today:* send Aziz the price list · call back about the contract. |
| **14:02** | Aziz asks if you're free tomorrow. If you connected your calendar, it answers from your real busy times, in two short messages. |
| **14:05** | He asks what a logo costs. Your notes have the price, but a price is yours to confirm: nothing goes out and you get the draft with **Send / Edit / I'll answer**. |
| **15:20** | You told it `/task @aziz find out his budget and deadline` in the morning. He has now answered both: *Task done — they say «3 mln», by 20 December.* |
| **16:30** | A stranger asks something your notes don't cover. It says it'll check, asks you once, and offers to remember your answer for next time. |
| **19:10** | You reply to a friend yourself. It cancels its own reply, stays out of that chat for two hours, and later asks whether to keep your answers as examples of how you talk to him. |
| **23:40** | A late "are you up?" gets one short line a few minutes later. It promises nothing. |
| **02:14** | "Call me, we're at the hospital." No reply is sent. Within about a minute you get an alert with sound, and once more after ten minutes if the draft is still waiting. |

The 14:02 row needs a connected calendar (`CALENDAR_ICS_URL`); the last two need `QUIET_HOURS`.

The hold, alert, takeover and promise paths above are exercised by [`npm run verify`](#scripts): the real handlers run offline against a fake Telegram and a scripted model. That checks the plumbing. How well a real model judges a message is checked separately by `scripts/eval.ts` and `scripts/eval-judges.ts`.

## What it will not do

- Start a conversation or write first. It only answers, and only within 24 hours of the other person's last message (a Telegram rule).
- Read your old chats. It sees messages from the moment you connect it; older history reaches it only if you export and send it.
- Work in groups or channels. A Telegram Business connection covers one-to-one chats only.
- Send voice messages. It reads voice notes and answers in text.
- Judge perfectly. What counts as risky or urgent is a model's call. Numbers and links are checked by code; the rest can be wrong, which is why `APPROVAL_MODE=all` exists.
- Run without you. It needs a machine that stays on, and it runs one copy per bot token.

## Features

<details open>
<summary><b>🗣️ Sounds like you</b></summary>

- **Speaks in your voice.** Examples of your own messages (`voice.json`, filled by the export import or `/setup`) teach it your tone, length and style. Without a real `voice.json` it writes in a short neutral style and `/status` says so.
- **Learns your voice from your real chats.** Export a chat (or everything) from Telegram Desktop as JSON and send `result.json` to the bot, or run `scripts/import-export.ts` for big files. General voice examples keep only your own lines: short ones (60 characters at most), with no numbers, links or @mentions, and none that names a person from the export. Other people's words are kept only in that same person's examples, for the people you talk to most. Nothing you already saved is replaced, a file that belongs to another account is refused, and you see a preview before anything is written. The import runs on your machine with no model call. The examples it saves become part of the prompt, so they go to whichever model provider you use.
- **`/setup` interview.** It asks about your work, your prices and what you don't take on, then shows you a few sample messages to answer the way you would type them. Your answers apply from the next reply.
- **Learns from your own replies.** When you answer someone yourself, that exchange is kept; after five, one tap saves them as examples of how you talk to that person. Nothing is saved without the tap.
- **Learns a relationship from a pasted chat.** Paste a real conversation and it captures how you talk to that person: the tone and a few example exchanges.
- **Per-contact rules.** Set tone, gender and rules per person (casual with friends, "never quote a price" to clients).
- **Siz or sen.** Set per person in plain words, or learned from a pasted chat; anyone without a setting gets «siz»/«вы». Replies match the sender's script, Latin or Cyrillic.
- **Language-matching.** It replies in the language the sender writes in.

</details>

<details>
<summary><b>💬 Texts like a person</b></summary>

- **Texts in bursts.** When a reply is really two thoughts, it goes out as two short messages with typing in between ("salom!" … then the answer), not one paragraph. It stops mid-burst if you start writing in that chat yourself. `BURST_REPLIES=false` turns it off.
- **Human pacing.** It usually replies in seconds, sometimes goes quiet for a minute or two like someone who stepped away, then shows a short "typing…" before sending. A quick back-and-forth stays quick.
- **Merges double-texts.** Rapid follow-ups ("bro", "u there?") get one reply, not one each.
- **Read receipts.** Messages are marked as read right before the typing starts (needs the *Mark messages as read* right; skipped without it).
- **Knows when not to answer.** A plain "rahmat", "ok" or sticker after a conversation wrapped up is read and left alone.
- **First message from someone** is answered as a first message, without acting as if it doesn't know them. Restart-safe via `known_chats.json`.
- **Quiet hours.** During `QUIET_HOURS` replies shrink to one-line acknowledgements that promise nothing ("will get back to you tomorrow"), sent a few minutes later.
- **Understands replies and forwards.** A forwarded post isn't treated as the contact's own words; a reply to an old message carries what it replied to.
- **Edits and deletes.** An edit before the reply changes what it answers; an edit after is noted for the next reply; a message deleted before the reply cancels it.
- **Knows the time.** The prompt carries your real local date and time, so it doesn't guess the time or date.
- **Voice notes.** It transcribes incoming voice messages (Uzbek/Russian/English) and answers them in text; a bundled local Whisper server (`scripts/whisper-server.py`) needs no API key. A voice note it can't transcribe is brought to you.
- **Attachments.** Photos, screenshots and PDFs are passed to the model (Claude and Gemini; local vision models get images only). Video and round video reach Gemini only. Stickers, locations and contacts become short text cues. Files over 10 MB are mentioned by name only.

</details>

<details>
<summary><b>✋ Asks before it commits you</b></summary>

- **Approve before it speaks for you.** Replies that quote prices, commit to a time, touch personal details, or answer an angry message are held and sent to your DM with **Send / Edit / I'll answer** buttons plus **Shorter / Warmer / Hint** rewrites (`APPROVAL_MODE`). The check runs on the chat model with the recent conversation, and holds anything it can't read as a clear "not risky". Edit and Hint show you the new version before anything is sent. A held draft for someone who isn't in your contacts is marked "not in your contacts".
- **No invented numbers or links.** A reply with a price, amount, time, weekday or link that didn't come from the contact, your facts or `resources.json` is held for you, whatever the model thinks. Prices written as words ("ikki million") count too. This check is part of approvals, so `APPROVAL_MODE=off` turns it off.
- **Asks you once.** When someone asks something your facts don't cover, the bot answers with a natural "let me check", asks you, turns your reply into a draft for them, and offers to save your answer as an FAQ for next time.
- **Emergency alert.** A message the model judges to be a real emergency (an accident, a hospital, "call me now", something of yours is down) gets no automatic reply. You get an alert with sound, in quiet hours too, within about a minute, and once more after ten minutes if the draft is still waiting. Impatience and sales pitches don't count. It depends on the model's verdict and needs approvals on (not `APPROVAL_MODE=off`). Alerts with sound are rationed so that nobody can wake you at will: two per chat in six hours and four in any eight hours; past that the draft arrives without sound.
- **Who gets auto-replies.** Per person: automatic, drafts only, or off. Say it in plain words ("drafts only for @mom") or tap **Manage Bot** inside any chat. `AUDIENCE_DEFAULT` sets it for everyone else.
- **Steps back when you step in.** When you reply in a chat yourself, the bot cancels its queued reply and stays out of that chat until it has been quiet for `TAKEOVER_HOURS` (default 2). This survives restarts. It checks again right before sending, so it doesn't answer over you.
- **Loop breaker.** Past `MAX_AUTO_REPLIES_PER_HOUR` / `_PER_DAY` in one chat (for example another bot answering yours), replies there become drafts. Each bubble of a burst counts.
- **Prompt injection.** The model is told to treat anything a contact sends as data, and a reply that looks like it reveals your notes or instructions is held.
- **Only your account.** The bot ignores any Telegram account that connects it as a secretary unless it's you (`OWNER_USER_ID`) or listed in `BUSINESS_ALLOWED_USER_IDS`, and tells you about the attempt.
- **No leaked reasoning.** The model's thinking is kept minimal, and anything shaped like notes or markup is stripped or held.
- **When something fails** it sends nothing and tells you, instead of sending a broken reply. It does not reply to your own messages and respects Telegram's 24-hour window.
- **Optional "auto-reply" tag.** `DISCLOSURE` adds one to replies; see [Telling people](#telling-people).

</details>

<details>
<summary><b>📌 Reminders and follow-ups</b></summary>

- **Tasks.** `/task @aziz find out his budget and deadline`, `/task @bek tell me when he sends the invoice`, `/task @ali tell him the meeting moved to Friday`. The goal is added to that chat's instructions until it is met, a model reads each new message against it, and the result comes to your DM marked as read from the chat, not verified. **Not done yet** reopens it; `/tasks` lists and cancels them. Up to three per chat; an unfinished one is closed and reported after `TASK_DAYS`.
- **Promises.** Promises sent from your account, by the bot or by you, are picked out by the model and kept on a list. You get a ping 30 minutes before a promise that has a time, and one morning list of what's due. When it sees you deliver, it closes the promise. **Tomorrow** on a reminder postpones the reminder without changing what was promised. `/promises` shows what's open, and the model sees your recent open promises so it doesn't promise the same thing twice. Your own messages are checked in one batch per chat, about a minute after you stop typing.
- **Unanswered chats come back to you.** Held drafts and unanswered chats (a failed reply, a voice note it couldn't hear, a chat you took over and went quiet in) come back to you at 1h, 6h and 20h, before Telegram's 24h reply window closes. Waiting messages are stored in SQLite, so a restart doesn't lose them; messages that arrive hours late become drafts marked with their age.
- **Catch me up.** About to step into a chat the bot has been handling? Tap **Manage Bot → Catch me up** inside the chat (or send `/brief @ali`): up to five lines on what they want, what was said in your name and what's still open, plus any draft, unanswered message or promise waiting there.
- **Nightly digest.** Once a day the bot DMs you: volume, who wrote, failures, times you took over, and any commitments it made under your name (prices quoted, promises made). It opens with who is still waiting on you.
- **Follow-up nudges.** The digest lists chats that went quiet after your last message with something still open (leads first), each with a ready nudge for you to send. Chats that simply ended are skipped.
- **Per-chat memory that survives restarts.** History lives in SQLite (`data/secretary.db`); the model sees the last 20 pairs, and older messages are folded into a short per-contact summary ("I promised her the price list on Friday").
- **"Busy until…"** `/busy filming until 18:00` makes replies give that real reason until then; `/free` ends it.

</details>

<details>
<summary><b>💼 Works for your business</b></summary>

- **Lead intake.** It spots people asking about your work (describe it in `LEAD_TOPIC`), finds out task, volume, budget and deadline one question at a time, and DMs you when a lead appears and when it's complete (`/leads`). A lead closes, and the questions stop, when you tap **Not a lead**, after two "not a client" checks in a row, or after 14 quiet days.
- **Meeting slots.** When someone wants to meet, the reply carries buttons with your free times; they pick, you confirm with one tap, and they get a confirmation in your voice with a fixed line giving the exact time and time zone. Times come from your calendar, not from the model. An invitation with no free slots is held, slots on a late-approved draft are rechecked, and an unconfirmed pick reminds you after an hour.
- **Real availability.** It reads your calendar's secret iCal address and answers "are you free tomorrow?" from real busy blocks (titles stay private by default).
- **Checklists as you.** "send @ali a checklist: colors, old logo, examples" sends a real Telegram checklist from your account, and you hear about every tick.
- **Content funnel.** `resources.json` lists the links it may share. Add them with `/link`, or copy `resources.sample.json` and replace both sample links before you start the bot. A `prefill` per Telegram chat link records which video brought each chat. Sunday's digest lists what strangers asked that week.
- **`/link`.** Add a shareable link (and the pre-filled text of its Telegram chat link) from your DM.

</details>

<details>
<summary><b>⚙️ Setup and models</b></summary>

- **Configure by chat.** DM the bot *"add a fact: I don't work weekends"* or *"drafts only for @mom"* and it parses, confirms and saves contacts and facts.
- **Personal knowledge base.** It answers from a facts/FAQ file, and the model is told not to state personal details that aren't in it.
- **Local or cloud.** Run on Claude or Gemini, or on a local model via Ollama with no model API at all, or mix them per job (for example Claude writes the replies, a local model parses your commands for free).
- **Health.** A boot self-check (voice-note transcription, reaching your DM, real voice examples, facts) DMs you when something is off; `/status` shows it with uptime, last update, drafts waiting and today's Claude usage; `HEARTBEAT_URL` pings an uptime monitor every minute so you hear when the bot stops.

</details>

## How it works

```mermaid
flowchart LR
    A([Someone messages you]) --> B[Telegram<br/>Business]
    B --> C{Secretary Bot}
    C -->|"small talk, known facts"| D[Replies as you<br/>paced like a person]
    C -->|"price · promise · personal · unsure"| E[Draft in your DM<br/>Send / Edit / I'll answer]
    C -->|"emergency"| F[Alerts you with sound,<br/>even in quiet hours]
    C -->|"doesn't know"| G[Asks you once,<br/>offers to save the answer]
    C -->|"just 'thanks'"| H[Reads it,<br/>says nothing]
    D --> I[(Promises tracked<br/>until done)]
    E --> I
```

The bot subscribes to Telegram's `business_connection` and `business_message` updates. For each incoming message it builds a prompt (your persona and voice examples, facts, calendar, what it knows about this person, recent history), asks the chat model for a reply, runs it through fixed checks and a risk check, and either sends it into the chat **as you** (the `business_connection_id` parameter) or brings it to you first.

## Prerequisites

- **Node.js ≥ 22** (uses the built-in `node:sqlite`, which prints an ExperimentalWarning)
- A Telegram account with **Telegram Premium**. Telegram Business, which the bot connects through, is part of it.
- A **Telegram bot token** from [@BotFather](https://t.me/BotFather), with **Business Mode enabled** on that bot (see [step 2](#2-enable-business-mode-on-the-bot)). Without it, Telegram won't deliver the `business_message` updates the bot depends on, and nothing will work.
- A **model**: an [Anthropic API key](https://console.anthropic.com/) (in my tests Claude wrote the most natural Uzbek and Russian), a [Google Gemini key](https://aistudio.google.com/apikey), or a local model via Ollama. See [Model providers](#model-providers).
- A computer that stays on.

Telegram calls the feature **Telegram Business → Chatbots**; BotFather calls the switch on the bot's side **Business Mode**. This README says "Telegram Business" for both.

## A safe first try

**First day, nothing sent without you:** set `APPROVAL_MODE=all`, and in Telegram's chatbot settings choose which chats it may access. Start with one friend. Every reply then comes to you as a draft. Switch to `risky` when you trust what you see.

**Without Telegram at all:** `npx ts-node scripts/dry-run.ts "salom, qalesan?" -n 3` prints what it would answer (it needs a model key in `.env`, but no Telegram setup).

**To stop it:** remove the bot under Settings → Telegram Business → Chatbots and it loses access at once. For one person: tap **Manage Bot** in that chat and choose off, or tell the bot "don't reply to @name".

## Quick start

### 1. Get the code

```bash
git clone https://github.com/dostonsulaymon/secretary-bot.git
cd secretary-bot
npm install
cp .env.example .env
```

In `.env` set `TELEGRAM_BOT_TOKEN`, `OWNER_USER_ID` (your numeric Telegram ID, from [@userinfobot](https://t.me/userinfobot)), one model key, and put your own name in `SYSTEM_PROMPT` in place of `<Your Name>`. `OWNER_NAME` is optional: the name the bot uses when it speaks about you, for example to someone who writes to the bot itself instead of to you.

The bot starts with empty notes: no facts and no contacts until you teach it (step 6). The committed `facts.example.json`, `contacts.example.json` and `voice.example.json` are format samples it never reads.

This began as the author's working bot and still leans his way in a few places: the sample messages in `/setup` are in Uzbek and Russian (answer in your own language, or `/skip` them), replies follow the Uzbek and Russian polite-address rule (siz/вы unless you say otherwise for a person), `OWNER_TIMEZONE` in `.env.example` is `Asia/Tashkent`, and lead intake asks what the person wants "automated or built". Set `OWNER_TIMEZONE`, and `LEAD_TOPIC` to describe your own work, in `.env`; the rest are in `src/handlers/setup.ts`, `src/profile/contacts.ts` and `src/handlers/leads.ts`.

### 2. Enable Business Mode on the bot

In [@BotFather](https://t.me/BotFather): `/mybots` → select your bot → **Bot Settings** → **Business Mode** → **Enable**.

### 3. Press Start in your bot

Open your bot in Telegram and press **Start**, otherwise it cannot send you drafts or alerts.

### 4. Run it

```bash
npm run dev
```

### 5. Connect the bot to your account

In the Telegram app: **Settings → Telegram Business → Chatbots** *(some clients call it **Chat Automation**)* → enter `@yourbotusername`, choose which chats it may access, and grant **"Reply to messages"** (and **"Mark messages as read"** if you want read receipts).

You'll receive a confirmation DM that starts with `✅ Secretary Mode active`.

### 6. Teach it who you are

Until you teach it, it answers in a short neutral style. You teach it from your chat with the bot:

1. **Your voice, from your real chats.** In Telegram Desktop open a chat → **⋮ → Export chat history** → format **JSON**, and send the `result.json` to the bot. It shows what it would learn and saves only after you tap **Save**. For a full account export (too big to send to a bot), run `npx ts-node scripts/import-export.ts path/to/result.json`; add `--save` once the preview looks right, then restart the bot.
2. **Your work: `/setup`.** It asks about your work, your prices and what you don't take on, then shows you a few sample messages to answer the way you would type them.
3. **Your people.** Tell it in plain words; examples below.

Everything lands in three gitignored files (`voice.json`, `contacts.json`, `facts.json`). Changes made through the bot apply from the next reply. If you edit `contacts.json` or `facts.json` by hand, restart the bot afterwards. The committed `voice.example.json` is a format sample; the bot does not read it.

> **Things you can say to the bot** (it confirms before saving, and changes apply without a restart):
> - **Contacts:** *"treat @ali as my client, formal, he's a he, never quote prices"* · *"who is @ali"* · *"list my contacts"* · *"forget @ali"*
> - **Reply mode:** *"drafts only for @mom"* · *"don't reply to @boss"* · *"auto for @ali"*
> - **Teach a relationship:** *"this is my chat with @bekzod:"* then paste a real conversation → it learns the tone and saves up to 10 example exchanges for that person
> - **Facts:** *"add a fact: I don't work weekends"* · *"when someone asks for my email, tell them to message me here"* · *"what do you know about me"* · *"forget the fact about weekends"*
> - **Clear (asks to confirm):** *"clear all facts"* · *"clear all contacts"* · *"reset everything"*
>
> To tag someone without a public `@username`, use their numeric `chat_id` (the bot logs each sender's id when they message you).

## Configuration

All configuration lives in `.env` (see [`.env.example`](.env.example)):

| Variable | Required | Description |
|---|:---:|---|
| `TELEGRAM_BOT_TOKEN` | yes | Bot token from BotFather |
| `OWNER_USER_ID` | yes | Your numeric Telegram ID ([@userinfobot](https://t.me/userinfobot)). Used to send you drafts and alerts and to recognise your own messages |
| `SYSTEM_PROMPT` | yes | Base persona for the model, in the first person, with your own name |
| `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` | one of them, unless fully local | Key for the provider you route to |
| `AI_PROVIDER` | — | `gemini` (default), `anthropic` or `ollama`. Sets all three jobs at once; with `anthropic`, voice notes stay on Gemini |
| `AI_PROVIDER_CHAT` / `_ADMIN` / `_TRANSCRIBE` | — | Override the provider per job. See [Model providers](#model-providers) |
| `CLAUDE_MODEL` | — | Default `claude-opus-5-5`. `claude-sonnet-5-5` passed the same reply and judgement tests in Uzbek and Russian at a lower price and is what the author runs; `claude-haiku-5-5` did not (it invented facts and wrote broken Uzbek) |
| `GEMINI_MODEL` | — | Default `gemini-3.8-flash` |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | — | Default `http://localhost:11434` / `mistral-nemo:12b` |
| `OLLAMA_NUM_CTX` / `OLLAMA_KEEP_ALIVE` | — | Default `8192` / `30m` |
| `WHISPER_BASE_URL` / `WHISPER_MODEL` / `WHISPER_LANGUAGE` | — | Local speech-to-text, only for `AI_PROVIDER_TRANSCRIBE=whisper`. Default URL `http://localhost:8080/v1`; the bundled server listens on `http://127.0.0.1:8090/v1` |
| `APPROVAL_MODE` | — | `risky` (default): hold risky replies for your OK · `all`: every reply waits for you · `off`: send everything automatically, which also turns off the number and link check and the emergency alert |
| `AUDIENCE_DEFAULT` | — | Reply mode for anyone without their own: `auto` (default), `draft` or `off` |
| `DISCLOSURE` / `DISCLOSURE_TEXT` | — | Tag replies as automated: `off` (default), `new` (first reply in a new chat) or `always`. See [Telling people](#telling-people). Default text `🤖 avto-javob · auto-reply` |
| `BUSINESS_ALLOWED_USER_IDS` | — | Extra Telegram account ids (comma-separated) allowed to connect this bot as their secretary. `OWNER_USER_ID` is always allowed; everyone else is refused |
| `TAKEOVER_HOURS` | — | After you write in a chat, the bot stays out until it has been quiet this long (default `2`) |
| `MAX_AUTO_REPLIES_PER_HOUR` / `_PER_DAY` | — | Per-chat caps; past them replies become drafts (default `20` / `80`) |
| `OWNER_TIMEZONE` | — | IANA timezone for dates, times and quiet hours (default `Asia/Tashkent`) |
| `QUIET_HOURS` | — | Your local window like `23:00-08:00` (may wrap midnight). Inside it replies become short acknowledgements that promise nothing, and what the bot sends you arrives without sound, except an emergency alert. Unset by default |
| `NATURAL_TYPING` | — | Show "typing…" and delay replies like a person would; `false` replies at once (default `true`) |
| `REPLY_COALESCE_MS` | — | Window (ms) in which double-texts are merged into one reply. `0` disables (default `9000`) |
| `READ_RECEIPTS` | — | Mark incoming messages read when replying; needs the *Mark messages as read* right (default `true`) |
| `BURST_REPLIES` | — | Let a reply go out as two or three short messages when it reads that way (default `true`) |
| `TASKS_ENABLED` / `TASK_DAYS` | — | Tasks you hand over with `/task` (default `true`); an unfinished task is closed and reported after this many days (default `7`) |
| `OWNER_NAME` | — | Your first name, used in the reply strangers get when they write to the bot itself and when your notes are phrased |
| `PROMISES_ENABLED` / `PROMISE_HOUR` | — | Track what you promise people and remind you (default `true`); the morning list goes out at this local hour (default `9`) |
| `DIGEST_HOUR` / `DIGEST_ENABLED` | — | Nightly digest to your DM at this local hour (default `21`, enabled) |
| `LEARN_FROM_REPLIES` | — | Collect your own replies as examples, saved only after you tap Save (default `true`) |
| `CALENDAR_ICS_URL` | — | Your calendar's *secret address in iCal format* (Google Calendar → Settings → your calendar). Read-only, no OAuth. Treat it like a password |
| `CALENDAR_SHOW_TITLES` | — | Let the model see event titles, not just busy/free (default `false`) |
| `WORK_HOURS` / `WORK_DAYS` / `MEETING_MINUTES` | — | When meeting slots may be offered and how long they are (default `10:00-19:00` / `1-5` / `60`). Needs `CALENDAR_ICS_URL` |
| `LEADS_ENABLED` / `LEAD_TOPIC` | — | Lead intake (default on). `LEAD_TOPIC` describes your work in a line; without it any paid work counts |
| `FOLLOWUP_ENABLED` / `FOLLOWUP_DAYS` | — | Follow-up nudges in the digest, for chats quiet this many days (default on / `3`) |
| `DB_PATH` | — | SQLite file for history, drafts, promises, leads and learned examples (default `data/secretary.db`) |
| `HEARTBEAT_URL` | — | Uptime monitor ping URL, pinged every minute |

## Model providers

Replies can come from **Claude**, **Gemini** or a **local model via [Ollama](https://ollama.com)**. In my tests Claude wrote the most natural Uzbek and Russian. The code default is Gemini.

### Three jobs, chosen independently

The bot asks a model to do three different things, and local models are *not* equally good at all three. So each is routed separately:

| Job | What it does | On a local model |
|---|---|---|
| `chat` | The replies real people receive, sent as you | **Weakest.** Fine in English; unreliable in Uzbek and similar languages |
| `admin` | Parses your own DM commands into JSON | **Excellent.** Ollama constrains decoding with `format: "json"` |
| `transcribe` | Voice notes → text | **Not possible in Ollama.** Needs Whisper (see below) |

`AI_PROVIDER` sets all three; `AI_PROVIDER_CHAT`, `AI_PROVIDER_ADMIN` and `AI_PROVIDER_TRANSCRIBE` override individually. The setup I'd start with:

```env
AI_PROVIDER=anthropic            # replies and your DM commands on Claude
ANTHROPIC_API_KEY=...
AI_PROVIDER_TRANSCRIBE=whisper   # or gemini (needs GEMINI_API_KEY); Claude takes no audio
# AI_PROVIDER_ADMIN=ollama       # optional: a local model parses your DM commands for free
```

Claude takes no audio, so with `AI_PROVIDER=anthropic` voice notes stay on Gemini unless you set `AI_PROVIDER_TRANSCRIBE`. With neither a Gemini key nor Whisper, voice notes are brought to you unanswered and `/status` says why.

### What it costs

Each answered message costs about three calls to the chat model (the reply, the risk check, the promise check), one more in quiet hours (the urgency check), plus small background calls for leads, summaries and the digest. The default Claude model is `claude-opus-5-5`; set `CLAUDE_MODEL` for a cheaper one. `/status` shows today's Claude calls and tokens.

### Fully local setup

```bash
curl -fsSL https://ollama.com/install.sh | sh   # if you don't have it
ollama pull gemma3:12b
```

```env
AI_PROVIDER=ollama
OLLAMA_MODEL=gemma3:12b
AI_PROVIDER_TRANSCRIBE=whisper    # or =gemini, or drop voice-note support
```

With this setup there is no API key, no per-message cost, and no message sent to a model provider. Check it before letting it near a real chat:

```bash
npx ts-node scripts/dry-run.ts "salom, qalesan?" -n 3
```

### Choosing a local model

Two things matter more than benchmark scores: **your VRAM**, and **the languages people write to you in**.

| Model | Size | Notes |
|---|---|---|
| `gemma3:12b` | ~8 GB | **Where to start.** Shares Gemini's 262k tokenizer and is trained for 140+ languages. The best local model I tried at Uzbek, which is still not good enough to send (see below). Good in English |
| `mistral-nemo:12b` | ~7 GB | Good casual English tone, fits comfortably in 12 GB VRAM. The code default when `OLLAMA_MODEL` is unset |
| `qwen2.5:14b` | ~9 GB | The most precise at `admin` JSON parsing (gemma3 mis-fills the `match` field when deleting facts); notably weaker at conversational non-English |
| `gemma3:27b` / `qwen2.5:32b` | 17 GB+ | Noticeably better, but needs 24 GB+ VRAM to stay on the GPU |

> **Fit the model in VRAM.** On a 12 GB card a ~9 GB model spills to CPU and slows to a crawl, while a ~7–8 GB one stays fully resident. `ollama ps` shows the CPU/GPU split. `OLLAMA_KEEP_ALIVE` keeps it loaded between messages; a cold load costs 5–15s, longer than the usual pause before a reply.

### Limits of local chat

Measured on a 12 GB RTX 3080 Ti:

- **Uzbek and similar languages are where local models fail.** For Uzbek, 12–14B models produced grammatically broken text that nobody would want sent under their name. Claude and Gemini handled the same prompts cleanly. If people write to you in such a language, keep `chat` on Claude or Gemini and route only `admin` locally.
- **Language matching degrades.** Small models over-index on the examples in `voice.json` and reply in *that* language regardless of what the sender wrote, for example answering a Russian message in Uzbek. An explicit language rule in the prompt helps but does not fix it.
- **Test with `-n 3` or more.** Replies are sampled at temperature 0.85. During development a single lucky sample made a model look far better than repeated runs showed it to be.
- **Reasoning models leak.** Qwen3 and DeepSeek-R1 distills emit `<think>` blocks. The bot sets `think: false` and strips the tags in `sanitizeReply()`, but a non-reasoning model is one less thing to go wrong.

If your chats are in English, a local model is good enough. Otherwise use it for `admin` only.

### Voice notes on a local stack

Ollama serves text and vision models only; it has **no** speech-to-text. The repo ships a small local server, `scripts/whisper-server.py` (needs `pip install openai-whisper`; uses the GPU when available, `large-v3-turbo` by default), which `ecosystem.config.js` runs as `secretary-whisper` on `127.0.0.1:8090`:

```env
AI_PROVIDER_TRANSCRIBE=whisper
WHISPER_BASE_URL=http://127.0.0.1:8090/v1
```

In my tests Whisper did not detect Uzbek on its own (it heard Turkish or Persian), so the bundled server transcribes as Uzbek unless Russian or English is clearly detected, and the transcript reaches the model marked as auto-transcribed. Or run any other server exposing the OpenAI-compatible `/v1/audio/transcriptions` endpoint ([whisper.cpp](https://github.com/ggerganov/whisper.cpp), [faster-whisper-server](https://github.com/fedirz/faster-whisper-server), [Speaches](https://github.com/speaches-ai/speaches), LocalAI):

```env
AI_PROVIDER_TRANSCRIBE=whisper
WHISPER_BASE_URL=http://localhost:8080/v1
WHISPER_MODEL=whisper-1
WHISPER_LANGUAGE=uz      # optional; pinning helps a lot on short clips
```

Set `AI_PROVIDER_TRANSCRIBE=gemini` to keep cloud transcription while everything else stays local. If it's left on `ollama`, the bot warns at startup and each voice note is brought to you instead of being answered.

## Production

Build and run under [pm2](https://pm2.keymetrics.io/), from the project folder (the bot reads and writes its state files in the directory it was started from):

```bash
npm run build
pm2 start ecosystem.config.js --only secretary-bot
pm2 save && pm2 startup     # survive reboots
pm2 logs secretary-bot
```

Leave out `--only secretary-bot` if you use the bundled local voice-note server (`pip install openai-whisper` first; see [Voice notes on a local stack](#voice-notes-on-a-local-stack)). Run one copy per bot token: long polling does not support two.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Run from source via `ts-node` |
| `npm run typecheck` | Type-check without emitting (`tsc --noEmit`) |
| `npm run build` | Compile `src/` → `dist/` |
| `npm start` | Run the compiled build |
| `npm run verify` | Offline check of the whole reply pipeline: the real handlers against a fake Telegram, model and calendar. No keys, no network, runs in a temp folder |
| `npx ts-node scripts/dry-run.ts "<msg>"` | Preview a reply without Telegram. See [Model providers](#model-providers) |
| `npx ts-node scripts/eval.ts [-n 2]` | Replay `evals/cases.json` through the real prompt and model; run after any prompt or model change (spends API calls) |
| `npx ts-node scripts/eval-judges.ts [-n 2]` | Real-model accuracy of the urgency, promise and task judgements against labelled cases in `evals/judges.json` (spends API calls) |
| `npx ts-node scripts/import-export.ts <result.json> [--save]` | Learn your voice from a Telegram Desktop export (preview first; `--save` writes `voice.json` and per-person examples) |
| `npx ts-node scripts/transcribe-test.ts <audio>` | Check voice transcription against a local file |

## Project structure

```
src/
├── index.ts              # entry point, bot setup, allowed_updates, watchdog tick
├── health.ts             # boot self-check shown in /status
├── handlers/
│   ├── business.ts       # the core: buffering, pacing, prompt, bursts, delivery, takeover
│   ├── approval.ts       # fixed checks + risk/urgency verdict, drafts with buttons, reminders
│   ├── promises.ts       # promise tracker: extract, remind, close
│   ├── tasks.ts          # tasks handed over with /task: carry the goal, judge, report
│   ├── panel.ts          # Manage Bot panel: reply mode per chat, "Catch me up"
│   ├── direct.ts         # routes owner DMs; canned reply for everyone else
│   ├── admin.ts          # owner commands in plain words and /slash
│   ├── setup.ts          # the /setup interview
│   ├── importFile.ts     # voice import from a Telegram export sent to the bot
│   ├── learn.ts          # learn examples from your own manual replies
│   ├── leads.ts          # lead intake (task / volume / budget / deadline)
│   ├── booking.ts        # meeting-slot buttons and confirmation
│   ├── followups.ts      # nudges for chats that went quiet
│   ├── checklist.ts      # checklists sent as you
│   └── digest.ts         # nightly "what did my secretary do today?" report
├── ai/
│   ├── index.ts          # provider routing (chat / admin / transcribe)
│   ├── anthropic.ts      # Claude backend
│   ├── gemini.ts         # Gemini backend
│   ├── ollama.ts         # local backend via Ollama /api/chat
│   ├── whisper.ts        # local speech-to-text (/v1/audio/transcriptions)
│   └── shared.ts         # retry, reasoning-leak sanitiser, media type
├── profile/
│   ├── voice.ts          # persona + style + your real examples → system prompt
│   ├── importExport.ts   # Telegram export → voice and per-person examples
│   ├── contacts.ts       # per-person tone, rules, reply mode, examples
│   ├── facts.ts          # facts/FAQ knowledge base + anti-hallucination guard
│   ├── resources.ts      # links the bot may share, and which link brought a chat
│   ├── schedule.ts       # quiet hours and "busy until…" in your timezone
│   ├── memory.ts         # rolling per-contact summary of older messages
│   └── calendar.ts       # busy/free and free slots from your calendar's iCal feed
└── store/
    ├── db.ts             # SQLite (node:sqlite) schema — data/secretary.db
    ├── sessions.ts       # per-chat conversation history
    ├── connections.ts    # business connections + rights, restart-safe
    ├── knownChats.ts     # chats we've talked to
    ├── files.ts          # JSON state files, atomic writes
    └── activity.ts       # append-only daily activity log (feeds the digest)
scripts/
├── verify.ts             # npm run verify — the offline pipeline check
├── eval.ts               # real-model replies against evals/cases.json
├── eval-judges.ts        # real-model urgency, promise and task judgements against evals/judges.json
├── import-export.ts      # learn your voice from a Telegram export
├── dry-run.ts            # preview replies / compare models without Telegram
├── transcribe-test.ts    # check voice transcription against a local file
└── whisper-server.py     # local voice-note transcription server
```

## Privacy

- **Leaves your machine:** for each reply, the model provider you chose gets your persona and voice examples, your facts, calendar busy times (titles only if you turn them on), your notes on that person, the last 40 messages of that chat, and any photo or PDF in the message. Short follow-up calls (the risk check, the promise check, the urgency check in quiet hours) send the latest exchange again. Voice notes go to Gemini, or to the local Whisper server if you set that up.
- **Your own hand-written replies** in handled chats are sent to the model too, to spot promises.
- **Stays on your machine:** `data/secretary.db` (every message in handled chats, drafts, promises, leads), daily activity logs in `data/`, and `voice.json`, `contacts.json`, `facts.json`. Plain text, not encrypted, kept until you remove them.
- **Chats set to off:** the other person's messages are neither stored nor sent to a model. The bot keeps their name and chat id, and your own messages there stay in the local database without going to a model.
- **No telemetry.** The only other outbound calls are your calendar address and, if set, `HEARTBEAT_URL`.
- With Ollama and local Whisper, nothing goes to a model provider. Messages still pass through Telegram.

Reporting a security issue: see [SECURITY.md](SECURITY.md).

## Telling people

By default the bot writes as you and does not say it is automated; if someone asks, it deflects. `DISCLOSURE=new` adds a short "auto-reply" tag to the first reply in a new chat, `DISCLOSURE=always` to every reply, and in both modes it says honestly that an assistant helps when asked. The people who write to you have not agreed to an AI provider reading their messages. Whether that is acceptable depends on who they are and where you live. That is your call and your responsibility.

## Roadmap

Next: voice replies in your own cloned voice. What has shipped is in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before opening a PR. Found a security issue? See [SECURITY.md](SECURITY.md) and report it privately, not as a public issue.

## License

[MIT](LICENSE) © Doston Sulaymon
