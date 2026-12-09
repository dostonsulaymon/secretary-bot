import { loadJsonFile, writeJsonAtomic } from "../store/files";
import { join } from "path";

/**
 * Per-contact awareness: who the bot is talking to, and how to behave with them.
 * Loaded at startup from contacts.json (empty when the file is absent),
 * then held in memory as the source of truth. Mutations persist back to
 * contacts.json so the owner can edit contacts by DMing the bot — no restart.
 */

export interface ContactExample {
  them: string;
  me: string;
}

export interface Contact {
  name?: string;
  relationship?: string;
  gender?: "male" | "female";
  /** How the owner addresses them: sen/ты (familiar) or siz/вы (polite). */
  register?: "sen" | "siz";
  tone?: string;
  notes?: string;
  examples?: ContactExample[];
  /** auto = reply on its own · draft = every reply waits for the owner · off = stay out of this chat. */
  mode?: ContactMode;
}

export type ContactMode = "auto" | "draft" | "off";
export const CONTACT_MODES: readonly ContactMode[] = ["auto", "draft", "off"];

function parseMode(raw: string | undefined, fallback: ContactMode): ContactMode {
  const v = (raw ?? "").trim().toLowerCase();
  return (CONTACT_MODES as readonly string[]).includes(v) ? (v as ContactMode) : fallback;
}
/** Mode for anyone without their own (AUDIENCE_DEFAULT=auto|draft|off). */
export const DEFAULT_MODE = parseMode(process.env.AUDIENCE_DEFAULT, "auto");

// Most recent example exchanges to keep per contact (rolling window).
export const MAX_CONTACT_EXAMPLES = 10;

interface ContactsFile {
  default?: { tone?: string };
  contacts?: Record<string, Contact>;
}


function loadContactsFile(): ContactsFile {
  return loadJsonFile<ContactsFile>("contacts", {});
}

const file = loadContactsFile();
const defaults = file.default;
const contacts: Record<string, Contact> = file.contacts ?? {};

/** Normalize a reference into a storage key: "@username" (lowercased) or a numeric id string. */
export function normalizeTarget(target: string): string | null {
  const t = target.trim().replace(/^@/, "");
  if (/^\d{4,}$/.test(t)) return t; // numeric chat_id
  if (/^[A-Za-z][\w]{2,}$/.test(t)) return "@" + t.toLowerCase(); // username
  return null;
}

// Calling an elder or a stranger "sen" is rude in Uzbek (same for ты in Russian), and the
// slip is easy to make when the voice examples are casual. Polite is the safe default.
function registerRule(register: Contact["register"]): string {
  if (register === "sen") return `Address them as «sen» (Russian: «ты») — you're on familiar terms.`;
  if (register === "siz") return `Address them as «siz» (Russian: «вы») — never «sen»/«ты», however casual the chat gets.`;
  return `Address them the way your past messages with them do; if that's unclear, use «siz» (Russian: «вы»). Never switch from siz to sen on your own.`;
}

function renderContact(c: Contact): string {
  const who = c.name ?? "this person";
  const rel = c.relationship ? ` (${c.relationship})` : "";
  const parts = [`You are talking to ${who}${rel}.`];
  if (c.gender) parts.push(`Refer to them as ${c.gender === "male" ? "he/him" : "she/her"}.`);
  parts.push(registerRule(c.register));
  if (c.tone) parts.push(`Tone: ${c.tone}.`);
  if (c.notes) parts.push(`Notes: ${c.notes}.`);

  let out = parts.join(" ");
  if (c.examples?.length) {
    out +=
      "\nHow you've actually talked with them before — mirror this voice and dynamic:\n" +
      c.examples.map((e) => `Them: ${e.them}\nYou: ${e.me}`).join("\n");
  }
  return out;
}

/**
 * Per-message contact context for the prompt: lookup by chat_id, then @username,
 * then the default. Returns "" if nothing applies.
 */
/**
 * A person can have two entries: one under @username (from the owner's words) and one
 * under the numeric chat id (from the in-chat Manage Bot buttons). Merge them, id entry
 * on top, so setting a reply mode never hides the tone, notes and examples.
 */
function findContact(chatId: number, username?: string): Contact | undefined {
  const byId = contacts[String(chatId)];
  const byName = username ? contacts["@" + username.toLowerCase()] : undefined;
  if (!byId || !byName) return byId ?? byName;
  return {
    ...byName,
    ...Object.fromEntries(Object.entries(byId).filter(([, v]) => v !== undefined && v !== "")),
    // A name the owner gave under @username beats one an import put on the id entry.
    name: byName.name || byId.name,
    examples: [...(byName.examples ?? []), ...(byId.examples ?? [])],
  } as Contact;
}

export function getContactContext(chatId: number, username?: string): string {
  const contact = findContact(chatId, username);

  if (contact) {
    // An entry holding only a name and imported examples says nothing about how to treat
    // this person, so the default tone still applies.
    const bare = !contact.relationship && !contact.tone && !contact.notes;
    return bare && defaults?.tone ? `${defaults.tone} ${renderContact(contact)}` : renderContact(contact);
  }
  if (defaults?.tone) {
    return `You have no saved notes about this person (they may still know you well). ${defaults.tone} ${registerRule(undefined)}`;
  }
  return registerRule(undefined);
}

export function isSavedContact(chatId: number, username?: string): boolean {
  // An entry that only holds a reply mode (set from the Manage Bot panel) says nothing
  // about who the person is.
  const c = findContact(chatId, username);
  return Boolean(c && (c.name || c.relationship || c.notes || c.tone || c.examples?.length));
}

export function getContactMode(chatId: number, username?: string): ContactMode {
  return findContact(chatId, username)?.mode ?? DEFAULT_MODE;
}

/** Set a chat's mode, keyed by its numeric id (what the in-chat Manage Bot button gives us). */
export function setContactMode(chatId: number, mode: ContactMode): void {
  const key = String(chatId);
  contacts[key] = { ...(contacts[key] ?? {}), mode };
  persist();
}

// --- Owner-facing mutations (persist to disk) ---

export function getContactByTarget(target: string): Contact | undefined {
  const key = normalizeTarget(target);
  return key ? contacts[key] : undefined;
}

export function listContacts(): Array<{ key: string; contact: Contact }> {
  return Object.entries(contacts).map(([key, contact]) => ({ key, contact }));
}

/** Merge a patch into a contact (creating it if new) and persist. Returns null for an invalid target. */
export function upsertContact(target: string, patch: Contact): { key: string; contact: Contact } | null {
  const key = normalizeTarget(target);
  if (!key) return null;
  const merged: Contact = { ...(contacts[key] ?? {}), ...stripEmpty(patch) };
  contacts[key] = merged;
  persist();
  return { key, contact: merged };
}

export function deleteContact(target: string): boolean {
  const key = normalizeTarget(target);
  if (!key || !contacts[key]) return false;
  delete contacts[key];
  persist();
  return true;
}

/** Append example exchanges to a contact (creating it if new), keeping the most recent MAX. */
export function addContactExamples(
  target: string,
  examples: ContactExample[],
): { key: string; count: number } | null {
  const key = normalizeTarget(target);
  if (!key) return null;
  const existing = contacts[key] ?? {};
  const merged = [...(existing.examples ?? []), ...examples].slice(-MAX_CONTACT_EXAMPLES);
  contacts[key] = { ...existing, examples: merged };
  persist();
  return { key, count: merged.length };
}

/** Remove all saved contacts (keeps the default policy). Returns how many were removed. */
export function clearContacts(): number {
  const n = Object.keys(contacts).length;
  for (const key of Object.keys(contacts)) delete contacts[key];
  persist();
  return n;
}

function stripEmpty(obj: Contact): Contact {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ) as Contact;
}

function persist(): void {
  const out: ContactsFile = { ...(defaults ? { default: defaults } : {}), contacts };
  writeJsonAtomic("contacts", out);
}
