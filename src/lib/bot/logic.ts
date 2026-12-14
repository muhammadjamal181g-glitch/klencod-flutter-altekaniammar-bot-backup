// Pure helpers for the Telegram bot (no network, no database) so they can be unit-tested.

export const OWNER_USERNAME = "ammran";

export type TgUser = { id: number; username?: string; first_name?: string };

export type StoredFile = {
  file_id: string;
  file_unique_id: string | null;
  file_type: "document" | "photo" | "video" | "audio" | "voice" | "animation";
  file_size: number | null;
  mime_type: string | null;
  suggested_name: string | null;
};

/** Key used to match file names: trimmed, single spaces, lower-case. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Parses "/cmd@bot args". Returns null for non-commands or commands addressed to another bot. */
export function parseCommand(
  text: string | undefined,
  botUsername: string | null,
): { cmd: string; args: string } | null {
  if (!text) return null;
  const m = text.trim().match(/^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  if (m[2] && botUsername && m[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return { cmd: (m[1] ?? "").toLowerCase(), args: (m[3] ?? "").trim() };
}

/**
 * Owner check. Once the owner's numeric id is stored, only that id counts
 * (usernames can be changed or taken by someone else). Before that, the
 * configured username claims ownership.
 */
export function isOwnerUser(from: TgUser | undefined, ownerId: string | null): boolean {
  if (!from) return false;
  if (ownerId) return String(from.id) === ownerId;
  return (from.username ?? "").toLowerCase() === OWNER_USERNAME.toLowerCase();
}

/** Extracts the uploadable file from a Telegram message, or null when there is none. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function extractFile(message: any): StoredFile | null {
  if (!message) return null;
  const base = (f: any, type: StoredFile["file_type"], name: string | null): StoredFile => ({
    file_id: f.file_id,
    file_unique_id: f.file_unique_id ?? null,
    file_type: type,
    file_size: f.file_size ?? null,
    mime_type: f.mime_type ?? null,
    suggested_name: name,
  });
  if (message.document) return base(message.document, "document", message.document.file_name ?? null);
  if (message.video) return base(message.video, "video", message.video.file_name ?? null);
  if (message.audio)
    return base(message.audio, "audio", message.audio.file_name ?? message.audio.title ?? null);
  if (message.animation) return base(message.animation, "animation", message.animation.file_name ?? null);
  if (message.voice) return base(message.voice, "voice", null);
  if (Array.isArray(message.photo) && message.photo.length > 0) {
    const largest = message.photo[message.photo.length - 1];
    return base(largest, "photo", null);
  }
  return null;
}

/** Validates a file name chosen by the owner. Returns an error message or null. */
export function validateName(name: string): string | null {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) return "الاسم فارغ، أرسل اسماً صحيحاً.";
  if (clean.startsWith("/")) return "لا يمكن أن يبدأ الاسم بالرمز /";
  if (clean.length > 100) return "الاسم طويل جداً (الحد الأقصى 100 حرف).";
  return null;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return "غير معروف";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const TYPE_LABELS: Record<string, string> = {
  document: "📄 ملف",
  photo: "🖼 صورة",
  video: "🎬 فيديو",
  audio: "🎵 صوت",
  voice: "🎙 رسالة صوتية",
  animation: "🎞 صورة متحركة",
};
export function typeLabel(t: string): string {
  return TYPE_LABELS[t] ?? "📄 ملف";
}

/* ---------------- AI ---------------- */

/** Every AI answer starts with this mark, so replies to it can continue the conversation. */
export const AI_MARK = "🤖 ";

export type AiAsk = { question: string; context: string | null };

/**
 * Decides whether a group message is a question for the AI:
 * "/ai …" or "/ask …", a message mentioning the bot, or a reply to one of the bot's AI answers.
 * An empty question ("/ai" alone) returns question "" so the caller can show usage.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getAiAsk(msg: any, botUsername: string | null): AiAsk | null {
  const text: string = typeof msg?.text === "string" ? msg.text.trim() : "";
  if (!text) return null;
  const replied = msg.reply_to_message;
  const repliedText: string | null = (replied?.text ?? replied?.caption ?? "").trim() || null;

  const cmd = parseCommand(text, botUsername);
  if (cmd) {
    if (cmd.cmd !== "ai" && cmd.cmd !== "ask") return null;
    if (cmd.args) return { question: cmd.args, context: repliedText };
    return { question: repliedText ?? "", context: null };
  }
  if (!botUsername) return null;

  const mention = new RegExp(`@${botUsername}(?![A-Za-z0-9_])`, "gi");
  if (mention.test(text)) {
    return { question: text.replace(mention, " ").replace(/\s+/g, " ").trim(), context: repliedText };
  }
  const toBot =
    replied?.from?.is_bot &&
    (replied.from.username ?? "").toLowerCase() === botUsername.toLowerCase() &&
    (repliedText ?? "").startsWith(AI_MARK.trim());
  if (toBot) return { question: text, context: repliedText };
  return null;
}

/** Splits long text into Telegram-sized chunks (max 4096 chars), preferring line breaks. */
export function splitMessage(text: string, max = 4000): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/* ---------------- admins ---------------- */

export type Role = "owner" | "admin";

/** Codes use letters/digits that can't be confused (no I, O, 0, 1). */
export const ADMIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ADMIN_CODE_LENGTH = 8;
export const ADMIN_CODE_TTL_HOURS = 24;

/** Builds a code from random bytes (32-letter alphabet, so b % 32 is unbiased). */
export function makeAdminCode(bytes: Uint8Array): string {
  return Array.from(bytes.slice(0, ADMIN_CODE_LENGTH), (b) => ADMIN_CODE_ALPHABET[b % 32]).join("");
}

/** Cleans what a user typed into a code, or null when it can't be a code. */
export function normalizeAdminCode(input: string | undefined | null): string | null {
  if (!input) return null;
  const c = input.trim().toUpperCase().replace(/[\s-]/g, "");
  return new RegExp(`^[${ADMIN_CODE_ALPHABET}]{${ADMIN_CODE_LENGTH}}$`).test(c) ? c : null;
}

/** Finds an admin code in "/start CODE", "/admin CODE" or a message that is only the code. */
export function extractAdminCode(text: string | undefined, botUsername: string | null): string | null {
  if (!text) return null;
  const cmd = parseCommand(text, botUsername);
  if (cmd) return cmd.cmd === "start" || cmd.cmd === "admin" ? normalizeAdminCode(cmd.args) : null;
  return normalizeAdminCode(text);
}

/** A code works once, and only before it expires. */
export function isCodeUsable(row: { used_by: number | null; expires_at: string }, now: Date): boolean {
  return row.used_by === null && new Date(row.expires_at).getTime() > now.getTime();
}

/** Panel actions only the owner may use: settings, admins, removing the bot from groups. */
const OWNER_ONLY_ACTIONS = new Set(["st", "t", "ad", "adn", "adv", "adr", "adry", "gl", "gly", "vfa", "vfb"]);

export function canUseAction(role: Role | null, action: string): boolean {
  if (!role) return false;
  if (role === "owner") return true;
  return !OWNER_ONLY_ACTIONS.has(action);
}

/* ---------------- identity check ---------------- */

/** Unknown users are asked to share their contact once they have sent this many messages. */
export const VERIFY_AFTER_MESSAGES = 2;

export type UserStatus = "new" | "pending" | "approved" | "verified" | "banned";

export function shouldAskForContact(status: string, messageCount: number): boolean {
  return status === "new" && messageCount >= VERIFY_AFTER_MESSAGES;
}

/** Only the sender's own contact counts (not a forwarded contact of someone else). */
export function isOwnContact(contact: { user_id?: number } | undefined | null, fromId: number): boolean {
  return !!contact && contact.user_id === fromId;
}

/** Banned users are ignored everywhere in the bot. */
export function isBlocked(status: string | null | undefined): boolean {
  return status === "banned";
}

/** The code the owner's approval gives must be sent back exactly (case and spaces ignored). */
export function matchesVerifyCode(input: string | undefined, code: string | null): boolean {
  if (!input || !code) return false;
  return normalizeAdminCode(input) === code;
}
