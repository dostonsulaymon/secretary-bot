# Security Policy

Secretary Bot connects to a personal Telegram account and handles private messages, API keys, and stored personal data. Please treat security issues seriously.

## Reporting a vulnerability

**Do not open a public issue for security vulnerabilities.**

Instead, report privately via [GitHub's private vulnerability reporting](https://github.com/dostonsulaymon/secretary-bot/security/advisories/new), or email **dostonibnsulaymon@gmail.com**.

Please include:
- A description of the issue and its impact
- Steps to reproduce
- Any suggested fix

You can expect an initial response within a few days.

## Handling secrets & personal data

- `TELEGRAM_BOT_TOKEN`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` and `CALENDAR_ICS_URL` live in `.env`, which is **gitignored**. Never commit them. The calendar address works like a password: anyone who has it can read your calendar.
- `voice.json`, `contacts.json`, `facts.json` and `resources.json` hold personal data and are **gitignored**. Only the `*.example.json` / `*.sample.json` templates are tracked.
- `data/` is **gitignored** too. It holds `secretary.db` (every message in the chats the bot handles, drafts, promises, leads) and the daily activity logs, in plain text and not encrypted. Anyone who can read that folder can read those chats, so keep it on a machine and a disk you trust.
- If a token is ever exposed (e.g. pasted in an issue), **revoke and rotate it immediately**: BotFather for the Telegram token, the Anthropic Console for the Claude key, Google AI Studio for the Gemini key, and Google Calendar's "Reset" for the secret iCal address.
- The bot only receives messages after connection; it has no access to prior chat history (Telegram Bot API limitation).
- What is sent to a model provider and what stays on your machine is listed under [Privacy](README.md#privacy) in the README.

## Scope

This project is provided as-is under the MIT License. Run it on infrastructure you trust; you are responsible for the account it manages.
