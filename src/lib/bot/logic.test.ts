import { describe, expect, it } from "vitest";
import {
  isBlocked,
  isOwnContact,
  matchesVerifyCode,
  shouldAskForContact,
  AI_MARK,
  canUseAction,
  extractAdminCode,
  isCodeUsable,
  makeAdminCode,
  normalizeAdminCode,
  extractFile,
  getAiAsk,
  isOwnerUser,
  normalizeName,
  parseCommand,
  splitMessage,
  validateName,
} from "./logic";

describe("bot rules", () => {
  it("only @ammran can claim ownership before the owner id is saved", () => {
    expect(isOwnerUser({ id: 1, username: "Ammran" }, null)).toBe(true);
    expect(isOwnerUser({ id: 2, username: "someone" }, null)).toBe(false);
  });

  it("after the owner id is saved, only that id is the owner (username alone is not enough)", () => {
    expect(isOwnerUser({ id: 555, username: "other" }, "555")).toBe(true);
    expect(isOwnerUser({ id: 9, username: "ammran" }, "555")).toBe(false);
  });

  it("/get takes the file name after the command, also when addressed to this bot", () => {
    expect(parseCommand("/get ملخص الفصل الأول", "altekaniammarbot")).toEqual({
      cmd: "get",
      args: "ملخص الفصل الأول",
    });
    expect(parseCommand("/get@AltekaniAmmarBot كتاب", "altekaniammarbot")).toEqual({
      cmd: "get",
      args: "كتاب",
    });
    expect(parseCommand("/get@otherbot كتاب", "altekaniammarbot")).toBeNull();
    expect(parseCommand("مرحبا", "altekaniammarbot")).toBeNull();
  });

  it("file names match regardless of case and extra spaces", () => {
    expect(normalizeName("  Math   Book ")).toBe(normalizeName("math book"));
  });

  it("rejects empty names and names starting with /", () => {
    expect(validateName("   ")).not.toBeNull();
    expect(validateName("/get")).not.toBeNull();
    expect(validateName("كتاب الرياضيات")).toBeNull();
  });

  it("picks the largest photo size and keeps document names", () => {
    const photo = extractFile({ photo: [{ file_id: "small" }, { file_id: "big" }] });
    expect(photo?.file_id).toBe("big");
    expect(photo?.file_type).toBe("photo");
    const doc = extractFile({ document: { file_id: "d1", file_name: "a.pdf" } });
    expect(doc?.suggested_name).toBe("a.pdf");
    expect(extractFile({ text: "hi" })).toBeNull();
  });
});

describe("AI in groups", () => {
  const bot = "altekaniammarbot";

  it("/ai and /ask send the question to the AI", () => {
    expect(getAiAsk({ text: "/ai ما هو الذكاء الاصطناعي؟" }, bot)?.question).toBe("ما هو الذكاء الاصطناعي؟");
    expect(getAiAsk({ text: "/ask@altekaniammarbot سؤال" }, bot)?.question).toBe("سؤال");
  });

  it("/ai alone asks for usage, unless it replies to a message (then that message is the question)", () => {
    expect(getAiAsk({ text: "/ai" }, bot)?.question).toBe("");
    expect(getAiAsk({ text: "/ai", reply_to_message: { text: "اشرح هذا" } }, bot)?.question).toBe("اشرح هذا");
  });

  it("mentioning the bot asks the AI without the mention", () => {
    expect(getAiAsk({ text: "@AltekaniAmmarBot كم الساعة في دمشق" }, bot)?.question).toBe("كم الساعة في دمشق");
  });

  it("replying to an AI answer from the bot continues, replying to its file messages does not", () => {
    const fromBot = { is_bot: true, username: bot };
    expect(getAiAsk({ text: "وضّح أكثر", reply_to_message: { from: fromBot, text: AI_MARK + "جواب" } }, bot)?.context).toBe(
      AI_MARK.trim() + " جواب",
    );
    expect(getAiAsk({ text: "شكراً", reply_to_message: { from: fromBot, caption: "📄 كتاب" } }, bot)).toBeNull();
  });

  it("ordinary group chat and file commands are not sent to the AI", () => {
    expect(getAiAsk({ text: "مرحبا يا شباب" }, bot)).toBeNull();
    expect(getAiAsk({ text: "/get كتاب" }, bot)).toBeNull();
  });

  it("long answers are split into Telegram-sized parts", () => {
    const parts = splitMessage("a ".repeat(5000), 4000);
    expect(parts.length).toBe(3);
    expect(parts.every((p) => p.length <= 4000)).toBe(true);
  });
});

describe("admins by code", () => {
  it("codes are 8 characters without confusing letters, and typing is forgiving", () => {
    const code = makeAdminCode(new Uint8Array([0, 1, 2, 3, 31, 32, 255, 100]));
    expect(code).toHaveLength(8);
    expect(code).not.toMatch(/[IO01]/);
    expect(normalizeAdminCode(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `)).toBe(code);
    expect(normalizeAdminCode("ABC")).toBeNull();
    expect(normalizeAdminCode("ABCDEFG0")).toBeNull();
  });

  it("a code is accepted from /start link, /admin, or sent alone", () => {
    expect(extractAdminCode("/start ABCD2345", "altekaniammarbot")).toBe("ABCD2345");
    expect(extractAdminCode("/admin abcd2345", "altekaniammarbot")).toBe("ABCD2345");
    expect(extractAdminCode("ABCD2345", "altekaniammarbot")).toBe("ABCD2345");
    expect(extractAdminCode("/get ABCD2345", "altekaniammarbot")).toBeNull();
    expect(extractAdminCode("مرحبا", "altekaniammarbot")).toBeNull();
  });

  it("a code works once and expires after its time", () => {
    const now = new Date("2026-11-10T18:00:00Z");
    expect(isCodeUsable({ used_by: null, expires_at: "2026-11-11T18:00:00Z" }, now)).toBe(true);
    expect(isCodeUsable({ used_by: 42, expires_at: "2026-11-11T18:00:00Z" }, now)).toBe(false);
    expect(isCodeUsable({ used_by: null, expires_at: "2026-11-10T17:59:00Z" }, now)).toBe(false);
  });

  it("admins manage files but not settings, admins, or removing the bot from groups", () => {
    for (const a of ["m", "f", "fv", "fs", "fr", "fd", "fdy", "u", "g", "gv", "s", "ai", "osint"]) {
      expect(canUseAction("admin", a)).toBe(true);
    }
    for (const a of ["st", "t", "ad", "adn", "adv", "adr", "adry", "gl", "gly"]) {
      expect(canUseAction("admin", a)).toBe(false);
      expect(canUseAction("owner", a)).toBe(true);
    }
    expect(canUseAction(null, "m")).toBe(false);
    expect(canUseAction(null, "osint")).toBe(false);
  });
});

describe("identity check", () => {
  it("asks for the contact on the second message of a new user", () => {
    expect(shouldAskForContact("new", 1)).toBe(false);
    expect(shouldAskForContact("new", 2)).toBe(true);
    expect(shouldAskForContact("pending", 5)).toBe(false);
  });
  it("accepts only the sender's own contact", () => {
    expect(isOwnContact({ user_id: 7 }, 7)).toBe(true);
    expect(isOwnContact({ user_id: 8 }, 7)).toBe(false);
    expect(isOwnContact({}, 7)).toBe(false);
  });
  it("blocks banned users", () => {
    expect(isBlocked("banned")).toBe(true);
    expect(isBlocked("verified")).toBe(false);
  });
  it("matches the verification code given on approval", () => {
    expect(matchesVerifyCode(" abcd-efgh ", "ABCDEFGH")).toBe(true);
    expect(matchesVerifyCode("ABCDEFGJ", "ABCDEFGH")).toBe(false);
  });
  it("only the owner can accept or ban", () => {
    expect(canUseAction("admin", "vfa")).toBe(false);
    expect(canUseAction("admin", "vfb")).toBe(false);
    expect(canUseAction("owner", "vfb")).toBe(true);
  });
});
