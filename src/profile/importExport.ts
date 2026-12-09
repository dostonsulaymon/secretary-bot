import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  addContactExamples,
  getContactByTarget,
  MAX_CONTACT_EXAMPLES,
  normalizeTarget,
  upsertContact,
  type ContactExample,
} from "./contacts";
import { addVoiceExamples, MAX_VOICE_EXAMPLES, type VoiceExample, type VoiceStyle } from "./voice";

/**
 * Learn the owner's voice from a Telegram Desktop JSON export (one chat, or the whole
 * account). parseExport() and planImport() are pure; currentState() and saveImport() are
 * the only parts that touch voice.json / contacts.json. No Telegram, no network.
 *
 * Nothing here removes anything: an import only fills the free slots under the caps in
 * voice.ts and contacts.ts. Chat history is older than whatever is already saved, and both
 * caps keep the newest entries, so appending a full batch would push newer examples out.
 */

const REPLY_WINDOW_SECONDS = 6 * 60 * 60;
const MAX_TEXT_CHARS = 160;
// The general voice goes into every chat's prompt, so its lines are kept shorter.
const MAX_VOICE_REPLY_CHARS = 60;
const MIN_REPLY_CHARS = 2;
const MIN_CONTACT_PAIRS = 5;
const MAX_CONTACT_CHATS = 20;
const MIN_STYLE_SAMPLE = 10;
// One Telegram message holds 4096 characters.
const MESSAGE_LIMIT = 4000;
const PREVIEW_NAME_CHARS = 30;
// Telegram's own cap on a first name (and on a last name).
const MAX_NAME_CHARS = 64;
const MIN_NAME_TOKEN = 3;
// Telegram Desktop before 2.7 (spring 2021) wrote ids with a peer-type flag on top:
// 2^32 + id for a user, 2^33 + id for a group or channel.
const OLD_USER_SHIFT = 2 ** 32;
const OLD_CHAT_SHIFT = 2 ** 33;

export interface ExportPair {
  /**
   * The other person's Telegram user id — what the Bot API reports as chat.id for them.
   * "chat:<id>" when the export doesn't show one person on the other side; such a chat
   * still teaches the general voice but never becomes a contact.
   */
  chatId: string;
  /** Their name as the export has it; "" for a deleted account. */
  chatName: string;
  incoming: string;
  reply: string;
  /** Unix seconds of the owner's first message in the reply. */
  at: number;
}

export interface ParsedExport {
  ownerId: string;
  /** Personal chats read. */
  chats: number;
  /** Groups, channels, bots, saved messages. */
  skippedChats: number;
  messages: number;
  /** Pairs found before the privacy filter. */
  rawPairs: number;
  /** Pairs that passed it. */
  pairs: ExportPair[];
  /** Lowercase stems of the names of the people in the export (see nameStems). */
  names: string[];
}

export interface ExistingState {
  voiceReplies: string[];
  voiceStyle: VoiceStyle;
  contactExamples: (chatId: string) => ContactExample[];
  contactName: (chatId: string) => string | undefined;
  /** False when a write would create contacts.json out of contacts.example.json. */
  contactsSafe: boolean;
}

export interface ContactPlan {
  chatId: string;
  /** For the preview: the saved name, else the export's, else "Unknown". */
  name: string;
  /** The export's name, when the contact has none saved — the only case a name is written. */
  newName?: string;
  examples: ContactExample[];
}

export interface ImportPlan {
  chats: number;
  skippedChats: number;
  messages: number;
  rawPairs: number;
  pairs: number;
  /** The owner's lines only (`incoming` is ""): other people's words never go into the general voice. */
  voice: VoiceExample[];
  /** Different chats the voice examples come from. */
  voicePeople: number;
  /** Unix seconds of the oldest and newest voice example; 0 when there are none. */
  voiceFrom: number;
  voiceTo: number;
  voiceExisting: number;
  style: VoiceStyle;
  contacts: ContactPlan[];
  contactsBlocked: boolean;
}

type Json = Record<string, unknown>;

function isRecord(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** JSON.parse whose error never quotes the file (V8's message includes a snippet of it). */
export function readExportJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("the file is not valid JSON");
  }
}

// --- Reading the export ---

function chatsOf(json: unknown): Json[] {
  if (isRecord(json)) {
    const list = isRecord(json.chats) ? json.chats.list : undefined;
    if (Array.isArray(list)) return list.filter(isRecord);
    if (Array.isArray(json.messages)) return [json];
  }
  throw new Error('not a Telegram Desktop JSON export (no "messages" or "chats.list")');
}

function messagesOf(chat: Json): Json[] {
  return Array.isArray(chat.messages) ? chat.messages.filter(isRecord) : [];
}

/**
 * Who wrote a message, as a bare Telegram user id: "user123" → "123". A channel
 * ("channel123") is returned as it is, so it never passes for a person. Exports from before
 * Telegram Desktop 2.7 carry a number instead — the bare id at first, 2^32 + id later.
 */
function senderId(msg: Json): string | undefined {
  const id = msg.from_id;
  if (typeof id === "number") return String(id >= OLD_USER_SHIFT && id < OLD_CHAT_SHIFT ? id - OLD_USER_SHIFT : id);
  return typeof id === "string" && id ? id.replace(/^user/, "") : undefined;
}

const isUserId = (id: string | undefined): id is string => id !== undefined && /^\d+$/.test(id);

/** Whose export the file says it is. `expected` only settles a file that could be read either way. */
function ownerInFile(json: unknown, personal: Json[], expected?: string): string {
  const info = isRecord(json) && isRecord(json.personal_information) ? json.personal_information.user_id : undefined;
  if (typeof info === "number" || (typeof info === "string" && info)) return String(info);

  // In a personal chat the chat id is the other person (2^32 + their id in old exports),
  // so whoever else wrote is the owner.
  const candidates = new Set<string>();
  for (const chat of personal) {
    const them = [String(chat.id), String(Number(chat.id) - OLD_USER_SHIFT)];
    for (const msg of messagesOf(chat)) {
      const from = senderId(msg);
      if (isUserId(from) && !them.includes(from)) candidates.add(from);
    }
  }
  if (expected && candidates.has(expected)) return expected;
  const [only, ...rest] = [...candidates];
  if (!only) throw new Error("can't tell which side is you: none of your own messages are in this export");
  if (!rest.length || expected) return only;
  throw new Error("can't tell which side is you in this export — set OWNER_USER_ID to your Telegram id and try again");
}

/**
 * The owner's user id. When OWNER_USER_ID is configured the file must agree with it:
 * otherwise someone else's export would be saved as "how you write". Only with no id
 * configured does the file decide.
 */
function findOwner(json: unknown, personal: Json[], hint?: number): string {
  const expected = hint !== undefined && Number.isFinite(hint) && hint > 0 ? String(hint) : undefined;
  const found = ownerInFile(json, personal, expected);
  if (expected && found !== expected) throw new Error("this export belongs to another account");
  return found;
}

function flattenText(text: unknown): string {
  if (typeof text === "string") return text;
  if (!Array.isArray(text)) return "";
  return text
    .map((part) => (typeof part === "string" ? part : isRecord(part) && typeof part.text === "string" ? part.text : ""))
    .join("");
}

/** One line of at most `max` UTF-16 units; cut between characters, never inside an emoji. */
function clip(text: string, max: number): string {
  const line = oneLine(text);
  if (line.length <= max) return line;
  let out = "";
  for (const char of line) {
    if (out.length + char.length > max - 1) break;
    out += char;
  }
  return `${out}…`;
}

/** Every run of whitespace, line breaks included, becomes one space: a stored text can't start a new line in a prompt. */
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

// What Telegram itself tagged. Only plain text and plain formatting pass; everything else
// (link, text_link, mention, mention_name, email, phone, bank_card, ton_address, hashtag,
// cashtag, bot_command, code, pre, spoiler, blockquote, unknown, and any type added later)
// drops the pair. Catches what a regex on the text misses: a link hidden behind a word, a
// mention by name instead of @handle, something the sender hid on purpose.
const PLAIN_ENTITIES = new Set(["plain", "bold", "italic", "underline", "strikethrough", "custom_emoji"]);

function hasPrivateEntity(msg: Json): boolean {
  return [msg.text, msg.text_entities].some(
    (parts) => Array.isArray(parts) && parts.some((p) => isRecord(p) && !PLAIN_ENTITIES.has(String(p.type))),
  );
}

interface Line {
  fromOwner: boolean;
  text: string;
  at: number;
  flagged: boolean;
}

// What the export adds to a message that carries a photo, file, sticker, voice note,
// location, contact, game, invoice, poll, checklist, giveaway, paid or self-destructing media.
const MEDIA_KEYS = [
  "photo",
  "file",
  "media_type",
  "sticker_emoji",
  "contact_information",
  "location_information",
  "place_name",
  "game_title",
  "invoice_information",
  "poll",
  "todo_list",
  "giveaway_information",
  "giveaway_results",
  "paid_stars_amount",
  "self_destruct_period_seconds",
  "rich_message",
];

/**
 * A message we can learn from, or null: service messages, forwards, anything sent through
 * an inline bot, and media — with a caption too, since the caption is about a picture we
 * can't see.
 */
function readLine(msg: Json, ownerId: string): Line | null {
  if (msg.type !== "message" || "forwarded_from" in msg || "via_bot" in msg) return null;
  if (MEDIA_KEYS.some((key) => key in msg)) return null;
  const from = senderId(msg);
  const text = oneLine(flattenText(msg.text));
  if (!from || !text) return null;
  const at = Number(msg.date_unixtime) || Date.parse(String(msg.date)) / 1000 || 0;
  return { fromOwner: from === ownerId, text, at, flagged: hasPrivateEntity(msg) };
}

interface RawPair extends ExportPair {
  flagged: boolean;
}

/** A name from the export as one line of at most 64 characters — it ends up in a prompt. */
function nameOf(value: unknown): string {
  return typeof value === "string" ? clip(value, MAX_NAME_CHARS) : "";
}

/**
 * Lowercase stems of the names of everyone the owner has a personal chat with: each word of
 * 3+ letters, without a final a/я ("Dilnoza" → "dilnoz", "Дима" → "дим") so that
 * "Dilnozaga" and "Диме" are caught too.
 */
function nameStems(personal: Json[], ownerId: string): string[] {
  const stems = new Set<string>();
  const add = (name: unknown): void => {
    if (typeof name !== "string") return;
    for (const word of name.toLowerCase().match(WORD) ?? []) {
      const stem = word.replace(/[aая]$/u, "");
      if ([...stem].length >= MIN_NAME_TOKEN) stems.add(stem);
      else if ([...word].length >= MIN_NAME_TOKEN) stems.add(word);
    }
  };
  for (const chat of personal) {
    add(chat.name);
    for (const msg of messagesOf(chat)) if (senderId(msg) !== ownerId) add(msg.from);
  }
  return [...stems];
}

// A word, with the apostrophes Uzbek spells oʻ / gʻ with.
const WORD = /[\p{L}\p{M}'ʻʼ’‘`]+/gu;

/** True when a word of the text starts with one of the name stems. */
function namesSomeone(text: string, stems: string[]): boolean {
  const words = text.toLowerCase().match(WORD) ?? [];
  return words.some((word) => stems.some((stem) => word.startsWith(stem)));
}

/**
 * Who a personal chat is with, read from the messages rather than the chat's "id": the
 * sender id is the plain user id in every current export, while "id" was 2^32 + user id
 * before Telegram Desktop 2.7 — and real user ids are above 2^32 now, so that number alone
 * can't be told apart. The name comes from their messages too ("from" is the full name;
 * the chat's "name" is the first name only).
 */
function otherSide(chat: Json, ownerId: string): { chatId: string; chatName: string } {
  const names = new Map<string, string>();
  for (const msg of messagesOf(chat)) {
    const from = senderId(msg);
    if (!from || from === ownerId) continue;
    const name = nameOf(msg.from);
    if (name || !names.has(from)) names.set(from, name);
  }
  const [only, ...rest] = [...names.keys()];
  const chatName = nameOf(chat.name);
  if (!isUserId(only) || rest.length) return { chatId: `chat:${String(chat.id)}`, chatName };
  return { chatId: only, chatName: names.get(only) || chatName };
}

/**
 * Their run of messages, then the owner's run. Anything unreadable (a photo, a forward, a
 * call) and any silence over six hours ends the exchange, so a pair never spans something
 * we couldn't see or a reply that came a day later.
 */
function pairsOf(chat: Json, ownerId: string): RawPair[] {
  const { chatId, chatName } = otherSide(chat, ownerId);
  const pairs: RawPair[] = [];
  let incoming: Line[] = [];
  let reply: Line[] = [];
  let lastAt = 0;

  const flush = (): void => {
    const first = reply[0];
    if (incoming.length && first) {
      pairs.push({
        chatId,
        chatName,
        incoming: incoming.map((l) => l.text).join(" "),
        reply: reply.map((l) => l.text).join(" "),
        at: first.at,
        flagged: [...incoming, ...reply].some((l) => l.flagged),
      });
    }
    incoming = [];
    reply = [];
  };

  for (const msg of messagesOf(chat)) {
    const line = readLine(msg, ownerId);
    if (!line) {
      flush();
      continue;
    }
    if (line.at - lastAt > REPLY_WINDOW_SECONDS) flush();
    lastAt = line.at;
    if (line.fromOwner) {
      if (incoming.length) reply.push(line);
    } else {
      if (reply.length) flush();
      incoming.push(line);
    }
  }
  flush();
  return pairs;
}

// --- Privacy filter ---

// A scheme, "www.", or word.tld in any script ("мойсайт.com", "сайт.рф"). The last also
// drops "rahmat.ertaga" (no space after the full stop) — losing a few harmless pairs is the
// right side to err on.
const URL_LIKE = /https?:\/\/|www\.|[\p{L}\p{N}_-]+\.\p{L}{2,}/iu;

/** These pairs end up in prompts used with other people: no numbers, links, handles, emails, long texts. */
function isShareable(text: string): boolean {
  return text.length <= MAX_TEXT_CHARS && !/\p{Nd}/u.test(text) && !text.includes("@") && !URL_LIKE.test(text);
}

function isClean(pair: RawPair): boolean {
  return (
    !pair.flagged && pair.reply.length >= MIN_REPLY_CHARS && isShareable(pair.incoming) && isShareable(pair.reply)
  );
}

/**
 * Read an export (single chat or full account) into clean {incoming, reply} pairs.
 * `ownerHint` is OWNER_USER_ID: when it is set, an export of any other account is refused.
 */
export function parseExport(json: unknown, ownerHint?: number): ParsedExport {
  const all = chatsOf(json);
  const personal = all.filter((c) => c.type === "personal_chat");
  if (!personal.length) {
    throw new Error("no personal chats in this export (groups, channels, bots and Saved Messages are skipped)");
  }
  const ownerId = findOwner(json, personal, ownerHint);

  const raw = personal.flatMap((chat) => pairsOf(chat, ownerId));
  const pairs = raw.filter(isClean).map(({ flagged: _flagged, ...pair }) => pair);
  return {
    ownerId,
    chats: personal.length,
    skippedChats: all.length - personal.length,
    messages: personal.reduce((n, chat) => n + messagesOf(chat).length, 0),
    rawPairs: raw.length,
    pairs,
    names: nameStems(personal, ownerId),
  };
}

// --- Choosing what to keep ---

const replyKey = (reply: string): string => reply.trim().toLowerCase();

/** Pairs per chat, newest first; chats ordered by their newest pair. */
function byChat(pairs: ExportPair[]): ExportPair[][] {
  const groups = new Map<string, ExportPair[]>();
  for (const pair of [...pairs].sort((a, b) => b.at - a.at)) {
    const group = groups.get(pair.chatId);
    if (group) group.push(pair);
    else groups.set(pair.chatId, [pair]);
  }
  return [...groups.values()];
}

/** Newest pair for each distinct reply, skipping replies already taken. */
function dedupe(pairs: ExportPair[], taken: Iterable<string>): ExportPair[] {
  const seen = new Set([...taken].map(replyKey));
  return [...pairs]
    .sort((a, b) => b.at - a.at)
    .filter((pair) => {
      const key = replyKey(pair.reply);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

const lengthBucket = (reply: string): number => (reply.length < 15 ? 0 : reply.length < 50 ? 1 : 2);

/**
 * Best-first candidates for the general voice: one per chat in turn, most recently active
 * chat first. On a chat's turn, of its five newest unused pairs take the one whose reply
 * length (short / medium / long) is least represented so far.
 */
function rankForVoice(pairs: ExportPair[], taken: string[]): ExportPair[] {
  const queues = byChat(dedupe(pairs, taken));
  const used = [0, 0, 0];
  const ranked: ExportPair[] = [];
  let progressed = true;
  while (ranked.length < MAX_VOICE_EXAMPLES && progressed) {
    progressed = false;
    for (const queue of queues) {
      if (!queue.length || ranked.length >= MAX_VOICE_EXAMPLES) continue;
      let best = 0;
      queue.slice(0, 5).forEach((pair, i) => {
        const current = queue[best];
        if (current && (used[lengthBucket(pair.reply)] ?? 0) < (used[lengthBucket(current.reply)] ?? 0)) best = i;
      });
      const [pick] = queue.splice(best, 1);
      if (!pick) continue;
      const bucket = lengthBucket(pick.reply);
      used[bucket] = (used[bucket] ?? 0) + 1;
      ranked.push(pick);
      progressed = true;
    }
  }
  return ranked;
}

function pickContacts(pairs: ExportPair[], existing: ExistingState): ContactPlan[] {
  const plans: ContactPlan[] = [];
  const chats = byChat(pairs)
    .filter((group) => group.length >= MIN_CONTACT_PAIRS)
    .sort((a, b) => b.length - a.length)
    .slice(0, MAX_CONTACT_CHATS);

  for (const group of chats) {
    const head = group[0];
    if (!head || normalizeTarget(head.chatId) !== head.chatId) continue;
    const saved = existing.contactExamples(head.chatId);
    const free = Math.max(0, MAX_CONTACT_EXAMPLES - saved.length);
    const picks = dedupe(group, saved.map((e) => e.me)).slice(0, free).reverse();
    if (!picks.length) continue;
    const savedName = existing.contactName(head.chatId);
    plans.push({
      chatId: head.chatId,
      name: savedName || head.chatName || "Unknown",
      ...(!savedName && head.chatName ? { newName: head.chatName } : {}),
      examples: picks.map((p) => ({ them: p.incoming, me: p.reply })),
    });
  }
  return plans;
}

function share<T>(items: T[], test: (item: T) => boolean): number {
  return items.length ? items.filter(test).length / items.length : 0;
}

/** Style hints that can be counted. Languages can't be told apart reliably here, so they're left alone. */
function measureStyle(replies: string[]): VoiceStyle {
  if (replies.length < MIN_STYLE_SAMPLE) return {};
  const style: VoiceStyle = {};

  const words = replies.map((r) => r.split(/\s+/).filter(Boolean).length).sort((a, b) => a - b);
  const median = words[Math.floor(words.length / 2)] ?? 0;
  const p90 = words[Math.floor(words.length * 0.9)] ?? median;
  style.length = `usually about ${median} ${median === 1 ? "word" : "words"}, rarely more than ${p90}`;

  const emoji = share(replies, (r) => /\p{Extended_Pictographic}/u.test(r));
  const pct = Math.max(1, Math.round(emoji * 100));
  style.emoji =
    emoji === 0
      ? "never"
      : emoji < 0.1
        ? `almost never (about ${pct}% of messages)`
        : emoji < 0.35
          ? `sometimes (about ${pct}% of messages)`
          : `often (about ${pct}% of messages)`;

  const cased = replies.filter((r) => /^[\p{Ll}\p{Lu}]/u.test(r));
  if (cased.length >= MIN_STYLE_SAMPLE) {
    const lower = share(cased, (r) => /^\p{Ll}/u.test(r));
    style.capitalization =
      lower >= 0.7
        ? "messages usually start in lowercase"
        : lower <= 0.3
          ? "messages usually start with a capital letter"
          : "mixed — some messages start lowercase, some with a capital";
  }
  return style;
}

/** Decide what an import would add, given what is already saved. Writes nothing. */
export function planImport(parsed: ParsedExport, existing: ExistingState): ImportPlan {
  // Stricter than the per-person examples, which only ever go back to the same person:
  // short lines, and none that names somebody from the export.
  const general = parsed.pairs.filter(
    (p) => p.reply.length <= MAX_VOICE_REPLY_CHARS && !namesSomeone(p.reply, parsed.names),
  );
  const ranked = rankForVoice(general, existing.voiceReplies);
  const free = Math.max(0, MAX_VOICE_EXAMPLES - existing.voiceReplies.length);
  // Oldest first: voice.ts keeps the tail when it trims.
  const chosen = ranked.slice(0, free).sort((a, b) => a.at - b.at);

  // Only fields the owner hasn't already set — a measured guess shouldn't replace his words.
  const style = Object.fromEntries(
    Object.entries(measureStyle(parsed.pairs.map((p) => p.reply))).filter(
      ([field]) => !existing.voiceStyle[field as keyof VoiceStyle],
    ),
  ) as VoiceStyle;

  return {
    chats: parsed.chats,
    skippedChats: parsed.skippedChats,
    messages: parsed.messages,
    rawPairs: parsed.rawPairs,
    pairs: parsed.pairs.length,
    voice: chosen.map((p) => ({ incoming: "", reply: p.reply })),
    voicePeople: new Set(chosen.map((p) => p.chatId)).size,
    voiceFrom: chosen[0]?.at ?? 0,
    voiceTo: chosen.at(-1)?.at ?? 0,
    voiceExisting: existing.voiceReplies.length,
    style,
    contacts: existing.contactsSafe ? pickContacts(parsed.pairs, existing) : [],
    contactsBlocked: !existing.contactsSafe,
  };
}

// --- State files ---

/** What is already saved in the working directory. */
export function currentState(): ExistingState {
  const voicePath = join(process.cwd(), "voice.json");
  const voice = existsSync(voicePath)
    ? (JSON.parse(readFileSync(voicePath, "utf8")) as { style?: VoiceStyle; examples?: VoiceExample[] })
    : {};
  return {
    voiceReplies: (voice.examples ?? []).map((e) => e.reply),
    voiceStyle: voice.style ?? {},
    contactExamples: (chatId) => getContactByTarget(chatId)?.examples ?? [],
    contactName: (chatId) => getContactByTarget(chatId)?.name,
    // contacts.ts loads contacts.example.json when contacts.json is absent and writes its
    // whole in-memory book on any save — the placeholder people would become real contacts.
    contactsSafe:
      existsSync(join(process.cwd(), "contacts.json")) || !existsSync(join(process.cwd(), "contacts.example.json")),
  };
}

/** Plan against the state as it is now, then write. Returns what was actually saved. */
export function saveImport(parsed: ParsedExport): ImportPlan {
  const plan = planImport(parsed, currentState());
  if (plan.voice.length || Object.keys(plan.style).length) addVoiceExamples(plan.voice, plan.style);
  for (const contact of plan.contacts) {
    addContactExamples(contact.chatId, contact.examples);
    // newName is only set for an entry with no name; upsertContact merges, so nothing else changes.
    if (contact.newName) upsertContact(contact.chatId, { name: contact.newName });
  }
  return plan;
}

// --- Text for the owner ---

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const day = (at: number): string => new Date(at * 1000).toISOString().slice(0, 10);

/** Whole lines packed into as few messages as fit Telegram's length limit; an over-long line is cut. */
function intoMessages(lines: string[]): string[] {
  const messages: string[] = [];
  let current = "";
  for (const raw of lines) {
    const line = raw.length > MESSAGE_LIMIT ? clip(raw, MESSAGE_LIMIT) : raw;
    if (current && current.length + 1 + line.length > MESSAGE_LIMIT) {
      messages.push(current);
      current = "";
      if (!line) continue;
    }
    current = current ? `${current}\n${line}` : line;
  }
  if (current) messages.push(current);
  return messages;
}

/**
 * What a save would write, as one or more messages (each fits in a Telegram message; print
 * them joined by a newline). Every general voice line is listed, because those go into the
 * prompt used with everyone.
 */
export function formatPreview(plan: ImportPlan): string[] {
  const lines = [
    "Telegram export — preview, nothing saved yet",
    "",
    `Chats: ${count(plan.chats, "personal chat")}` +
      (plan.skippedChats ? ` (${count(plan.skippedChats, "group/channel/bot chat")} skipped)` : ""),
    `Messages scanned: ${plan.messages}`,
    `Clean pairs: ${plan.pairs} (${plan.rawPairs - plan.pairs} more dropped: numbers, links, @, long texts)`,
    `General voice takes your side only, lines up to ${MAX_VOICE_REPLY_CHARS} characters that name nobody from the export.`,
    `General voice: ${count(plan.voice.length, "new example")} from ${count(plan.voicePeople, "person", "people")}` +
      ` (voice.json has ${plan.voiceExisting} of ${MAX_VOICE_EXAMPLES})`,
  ];
  if (!plan.voice.length && plan.voiceExisting >= MAX_VOICE_EXAMPLES) {
    lines.push("  voice.json is full — existing examples are never pushed out, so nothing is added there.");
  }

  const examples = plan.contacts.reduce((n, c) => n + c.examples.length, 0);
  lines.push(`Per-person examples: ${count(plan.contacts.length, "person", "people")}, ${count(examples, "example")}`);
  if (plan.contacts.length) {
    lines.push(
      `  ${plan.contacts.map((c) => `${clip(c.name, PREVIEW_NAME_CHARS)} (${c.examples.length})`).join(", ")}`,
    );
  }
  const named = plan.contacts.filter((c) => c.newName).length;
  if (named) {
    lines.push(`  ${count(named, "contact")} without a name ${named === 1 ? "gets" : "get"} the name shown here.`);
  }
  if (plan.contactsBlocked) {
    lines.push(
      "  ⚠️ No contacts.json here — skipped, because saving would copy the placeholder people from " +
        "contacts.example.json into it. Create contacts.json first, then import again.",
    );
  }

  const style = Object.entries(plan.style).map(([field, value]) => `${field}: ${value}`);
  if (style.length) lines.push(`Style measured from ${plan.pairs} replies — ${style.join("; ")}`);

  if (plan.voice.length) {
    const dates = plan.voiceFrom ? `, written ${day(plan.voiceFrom)} … ${day(plan.voiceTo)}` : "";
    lines.push(
      "",
      `General voice — all ${count(plan.voice.length, "line")} of yours that would be saved, used with everyone${dates}:`,
    );
    plan.voice.forEach((p, i) => lines.push(`${i + 1}. ${p.reply}`));
    lines.push(
      "",
      "An export can't tell your own messages from replies I sent in your name. If any line above is " +
        "mine, cancel and export a period from before I was answering.",
    );
  }
  return intoMessages(lines);
}

export function formatSaved(plan: ImportPlan): string {
  if (!plan.voice.length && !plan.contacts.length && !Object.keys(plan.style).length) {
    return "Nothing new to save — everything usable from this export is already on file, or there's no room for it.";
  }
  const examples = plan.contacts.reduce((n, c) => n + c.examples.length, 0);
  return (
    `✅ Saved ${count(plan.voice.length, "voice example")} (voice.json now has ${plan.voiceExisting + plan.voice.length})` +
    ` and ${count(examples, "example")} for ${count(plan.contacts.length, "person", "people")}.`
  );
}
