// Telegram Bot API calls through the Lovable connector gateway. Server-only.

const GATEWAY_URL = "https://connector-gateway.lovable.dev/telegram";

export class TelegramError extends Error {
  constructor(
    message: string,
    public description: string,
  ) {
    super(message);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function tg<T = any>(method: string, body: Record<string, unknown> = {}): Promise<T> {
  const LOVABLE_API_KEY = process.env["LOVABLE_API_KEY"];
  if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");
  const TELEGRAM_API_KEY_1 = process.env["TELEGRAM_API_KEY_1"];
  if (!TELEGRAM_API_KEY_1) throw new Error("TELEGRAM_API_KEY_1 is not configured");

  const res = await fetch(`${GATEWAY_URL}/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "X-Connection-Api-Key": TELEGRAM_API_KEY_1,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: { ok?: boolean; result?: T; description?: string } = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok || !json.ok) {
    console.error(`Telegram ${method} failed [${res.status}]: ${text}`);
    throw new TelegramError(`Telegram ${method} failed [${res.status}]: ${text}`, json.description ?? text);
  }
  return json.result as T;
}

/** Same as tg() but never throws; used for best-effort calls. */
export async function tgSafe(method: string, body: Record<string, unknown> = {}) {
  try {
    return await tg(method, body);
  } catch {
    return null;
  }
}

/** Webhook secret derived from the connection key, so both sides can compute it without a stored value. */
export async function deriveWebhookSecret(): Promise<string> {
  const key = process.env["TELEGRAM_API_KEY_1"];
  if (!key) throw new Error("TELEGRAM_API_KEY_1 is not configured");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`telegram-webhook:${key}`));
  const bytes = new Uint8Array(digest);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
