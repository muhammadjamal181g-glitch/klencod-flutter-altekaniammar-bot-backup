// Telegram update handling: owner-only control panel and uploads, /get in groups.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { tg, tgSafe, TelegramError } from "./telegram.server";
import { askAi } from "./ai.server";
import { canResearch, researchQuerySchema } from "./osint";
import { ResearchError, researchPublicTopic } from "./osint.server";
import {
  AI_MARK,
  ADMIN_CODE_TTL_HOURS,
  canUseAction,
  extractAdminCode,
  isBlocked,
  isOwnContact,
  matchesVerifyCode,
  shouldAskForContact,
  isCodeUsable,
  makeAdminCode,
  escapeHtml,
  getAiAsk,
  splitMessage,
  extractFile,
  formatSize,
  isOwnerUser,
  normalizeName,
  parseCommand,
  typeLabel,
  validateName,
  type Role,
  type StoredFile,
  type TgUser,
} from "./logic";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Settings = { owner_id?: string; bot_username?: string; [key: string]: string | undefined };
const PAGE_SIZE = 8;

async function loadSettings(): Promise<Settings> {
  const { data, error } = await supabaseAdmin.from("bot_settings").select("key,value");
  if (error) throw error;
  const s: Settings = {};
  for (const row of data ?? []) s[row.key] = row.value;
  return s;
}

async function setSetting(key: string, value: string) {
  const { error } = await supabaseAdmin
    .from("bot_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

const flag = (s: Settings, key: string, def: boolean) =>
  s[key] === undefined ? def : s[key] === "1";

async function botUsername(s: Settings): Promise<string | null> {
  if (s.bot_username) return s.bot_username;
  const me = await tgSafe("getMe");
  if (me?.username) {
    await setSetting("bot_username", me.username);
    s.bot_username = me.username;
    return me.username;
  }
  return null;
}

/* ---------------- state ---------------- */

async function getState(userId: number) {
  const { data } = await supabaseAdmin.from("bot_state").select("*").eq("user_id", userId).maybeSingle();
  return data;
}
async function setState(userId: number, state: string, payload: Record<string, unknown>) {
  await supabaseAdmin
    .from("bot_state")
    .upsert({ user_id: userId, state, payload: payload as any, updated_at: new Date().toISOString() });
}
async function clearState(userId: number) {
  await supabaseAdmin.from("bot_state").delete().eq("user_id", userId);
}

/* ---------------- sending ---------------- */

const send = (chat_id: number, text: string, extra: Record<string, unknown> = {}) =>
  tg("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

async function edit(chat_id: number, message_id: number, text: string, keyboard?: any[][]) {
  try {
    await tg("editMessageText", {
      chat_id,
      message_id,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: keyboard ? { inline_keyboard: keyboard } : undefined,
    });
  } catch (e) {
    if (e instanceof TelegramError && e.description.includes("message is not modified")) return;
    // Message too old / deleted: send a fresh one instead.
    await send(chat_id, text, keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {});
  }
}

const SEND_METHOD: Record<string, [string, string]> = {
  document: ["sendDocument", "document"],
  photo: ["sendPhoto", "photo"],
  video: ["sendVideo", "video"],
  audio: ["sendAudio", "audio"],
  voice: ["sendVoice", "voice"],
  animation: ["sendAnimation", "animation"],
};

async function sendStoredFile(chat_id: number, file: any, replyTo?: number) {
  const [method, field] = SEND_METHOD[file.file_type] ?? ["sendDocument", "document"];
  await tg(method, {
    chat_id,
    [field]: file.file_id,
    caption: `📄 <b>${escapeHtml(file.name)}</b>`,
    parse_mode: "HTML",
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
}

/* ---------------- AI ---------------- */

const AI_FAIL: Record<"credits" | "busy" | "error", string> = {
  credits: "⚠️ رصيد الذكاء الاصطناعي انتهى حالياً، حاول لاحقاً.",
  busy: "⏳ الذكاء الاصطناعي مشغول الآن، حاول بعد قليل.",
  error: "⚠️ تعذّر الحصول على رد الآن، حاول مرة أخرى.",
};

async function answerWithAi(chat_id: number, question: string, context: string | null, replyTo?: number) {
  await tgSafe("sendChatAction", { chat_id, action: "typing" });
  const res = await askAi(question, context);
  const text = res.ok ? AI_MARK + res.text : AI_FAIL[res.reason];
  const chunks = splitMessage(text);
  for (let i = 0; i < chunks.length; i++) {
    await tg("sendMessage", {
      chat_id,
      text: chunks[i],
      disable_web_page_preview: true,
      ...(i === 0 && replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
  }
}

const AI_HELP_GROUP =
  "🤖 <b>الذكاء الاصطناعي</b>\n\nاسألني بإحدى الطرق:\n" +
  "• <code>/ai سؤالك</code>\n" +
  "• اذكرني في رسالتك مع السؤال\n" +
  "• رُدّ على أي جواب مني لمتابعة الحديث";

const RESEARCH_HELP =
  "🔎 <b>استخبارات المصادر المفتوحة</b>\n\n" +
  "أرسل موضوعاً أو اسم جهة عامة للحصول على ملخص مع المصادر.\n" +
  "مثال: <code>/osint منظمة الصحة العالمية ومهامها</code>\n\n" +
  "المعلومات المنشورة قد تكون ناقصة أو غير دقيقة. البحث والتلخيص يستهلكان رصيد Lovable.\n" +
  "/cancel للإلغاء.";

async function answerWithResearch(chatId: number, userId: number, query: string, role: Role | null) {
  if (!canResearch(role)) {
    await send(chatId, "🔒 البحث الموثق متاح للمالك والمشرفين فقط.");
    return;
  }
  const checked = researchQuerySchema.safeParse(query);
  if (!checked.success) {
    await send(chatId, "أرسل موضوعاً بين 3 و500 حرف للبحث في المصادر العامة.");
    return;
  }
  await send(chatId, "🔎 جارٍ البحث في المصادر العامة وتلخيص النتائج…");
  await tgSafe("sendChatAction", { chat_id: chatId, action: "typing" });
  try {
    const result = await researchPublicTopic(checked.data, userId);
    const body = result.summary || (result.sources.length
      ? result.sources.map((source, i) => `[${i + 1}] ${source.title}\n${source.excerpt.slice(0, 500)}`).join("\n\n")
      : "لم أجد مصادر عامة مناسبة لهذا الموضوع. جرّب صياغة أكثر تحديداً.");
    const text = `🔎 بحث موثق: ${checked.data}\nتاريخ البحث: ${result.searchedAt.slice(0, 10)}\n\n` +
      (result.warning ? `${result.warning}\n\n` : "") + body +
      (result.sources.length ? "\n\nالمصادر:\n" + result.sources.map((source, i) => `[${i + 1}] ${source.title}\n${source.url}`).join("\n\n") : "");
    for (const chunk of splitMessage(text)) {
      await tg("sendMessage", { chat_id: chatId, text: chunk, disable_web_page_preview: true });
    }
  } catch (error) {
    console.error("Public research failed", error);
    const message = error instanceof ResearchError && (error.status === 402 || error.body.includes("Credit limit reached"))
      ? "⚠️ رصيد البحث أو حد الإنفاق لا يسمح بهذا الطلب. راجع رصيد Lovable وحدود الإنفاق."
      : "⚠️ تعذّر البحث الآن. حاول لاحقاً أو تحقق من اتصال خدمة البحث.";
    await send(chatId, message);
  }
}

/* ---------------- files ---------------- */

async function findFileByName(name: string) {
  const { data } = await supabaseAdmin
    .from("bot_files")
    .select("*")
    .eq("name_key", normalizeName(name))
    .maybeSingle();
  return data;
}

async function searchFiles(q: string, limit = 5) {
  const pattern = `%${normalizeName(q).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const { data } = await supabaseAdmin
    .from("bot_files")
    .select("name")
    .ilike("name_key", pattern)
    .order("name")
    .limit(limit);
  return data ?? [];
}

async function saveFile(chat_id: number, file: StoredFile, rawName: string): Promise<boolean> {
  const err = validateName(rawName);
  if (err) {
    await send(chat_id, `⚠️ ${err}`);
    return false;
  }
  const name = rawName.trim().replace(/\s+/g, " ");
  const existing = await findFileByName(name);
  if (existing) {
    await send(
      chat_id,
      `⚠️ يوجد ملف بالاسم <b>${escapeHtml(name)}</b> مسبقاً.\nأرسل اسماً آخر، أو /cancel للإلغاء.`,
    );
    return false;
  }
  const { error } = await supabaseAdmin.from("bot_files").insert({
    name,
    name_key: normalizeName(name),
    file_id: file.file_id,
    file_unique_id: file.file_unique_id,
    file_type: file.file_type,
    file_size: file.file_size,
    mime_type: file.mime_type,
  });
  if (error) throw error;
  await send(
    chat_id,
    `✅ تم حفظ الملف باسم <b>${escapeHtml(name)}</b>\n\nيمكن للأعضاء طلبه في الجروب بكتابة:\n<code>/get ${escapeHtml(name)}</code>`,
    { reply_markup: { inline_keyboard: [[{ text: "🏠 لوحة التحكم", callback_data: "m" }]] } },
  );
  return true;
}

/* ---------------- admins ---------------- */

async function resolveRole(from: TgUser | undefined, s: Settings): Promise<Role | null> {
  if (!from) return null;
  if (isOwnerUser(from, s.owner_id ?? null)) return "owner";
  const { data } = await supabaseAdmin.from("bot_admins").select("user_id").eq("user_id", from.id).maybeSingle();
  return data ? "admin" : null;
}

const displayName = (a: { username?: string | null; first_name?: string | null; user_id?: number; id?: number }) =>
  a.username ? `@${a.username}` : a.first_name || String(a.user_id ?? a.id ?? "");

async function createAdminCode(): Promise<{ code: string; expires_at: string }> {
  for (let i = 0; i < 5; i++) {
    const code = makeAdminCode(crypto.getRandomValues(new Uint8Array(8)));
    const expires_at = new Date(Date.now() + ADMIN_CODE_TTL_HOURS * 3600_000).toISOString();
    const { error } = await supabaseAdmin.from("bot_admin_codes").insert({ code, expires_at });
    if (!error) return { code, expires_at };
    if (error.code !== "23505") throw error;
  }
  throw new Error("could not create a unique admin code");
}

/** Redeems a code for the sender. Returns true when the sender became an admin. */
async function redeemAdminCode(chatId: number, from: TgUser & { first_name?: string }, code: string, s: Settings) {
  const { data: row } = await supabaseAdmin.from("bot_admin_codes").select("*").eq("code", code).maybeSingle();
  if (!row || !isCodeUsable(row, new Date())) {
    await send(chatId, "❌ الكود غير صحيح أو مستخدم أو منتهي الصلاحية.\nاطلب كوداً جديداً من المالك.");
    return false;
  }
  // Claim atomically so the same code can't be used twice at once.
  const { data: claimed } = await supabaseAdmin
    .from("bot_admin_codes")
    .update({ used_by: from.id, used_at: new Date().toISOString() })
    .eq("code", code)
    .is("used_by", null)
    .gt("expires_at", new Date().toISOString())
    .select("code")
    .maybeSingle();
  if (!claimed) {
    await send(chatId, "❌ الكود غير صحيح أو مستخدم أو منتهي الصلاحية.");
    return false;
  }
  const { error } = await supabaseAdmin.from("bot_admins").upsert({
    user_id: from.id,
    username: from.username ?? null,
    first_name: from.first_name ?? null,
  });
  if (error) throw error;
  await send(chatId, "✅ تمت إضافتك <b>مشرفاً</b> على البوت.\n\nيمكنك الآن رفع الملفات وإدارتها. أرسل /start لفتح لوحة التحكم.");
  if (s.owner_id) {
    await tgSafe("sendMessage", {
      chat_id: Number(s.owner_id),
      text: `👮 انضم مشرف جديد: ${escapeHtml(displayName(from))}`,
      parse_mode: "HTML",
    });
  }
  return true;
}

async function adminsView(): Promise<[string, any[][]]> {
  const { data } = await supabaseAdmin.from("bot_admins").select("*").order("added_at", { ascending: true });
  const kb: any[][] = (data ?? []).map((a) => [
    { text: `👮 ${displayName(a)}`.slice(0, 60), callback_data: `adv:${a.user_id}` },
  ]);
  kb.push([{ text: "➕ إنشاء كود مشرف", callback_data: "adn" }]);
  kb.push([{ text: "🏠 الرئيسية", callback_data: "m" }]);
  const text =
    `👮 <b>المشرفون</b> (${data?.length ?? 0})\n\n` +
    `المشرف يستطيع رفع الملفات وإعادة تسميتها وحذفها وعرض الإحصائيات.\n` +
    `لا يستطيع تغيير الإعدادات أو إدارة المشرفين أو إخراج البوت من الجروبات.\n\n` +
    `لإضافة مشرف: أنشئ كوداً وأرسله له. الكود يُستخدم مرة واحدة وينتهي بعد ${ADMIN_CODE_TTL_HOURS} ساعة.`;
  return [text, kb];
}

async function adminView(userId: number): Promise<[string, any[][]]> {
  const { data: a } = await supabaseAdmin.from("bot_admins").select("*").eq("user_id", userId).maybeSingle();
  if (!a) return ["⚠️ المشرف غير موجود.", [[{ text: "👮 المشرفون", callback_data: "ad" }]]];
  return [
    `👮 <b>${escapeHtml(displayName(a))}</b>\n\nالمعرّف: <code>${a.user_id}</code>\nأُضيف: ${new Date(a.added_at).toISOString().slice(0, 10)}`,
    [
      [{ text: "🗑 إزالة المشرف", callback_data: `adr:${a.user_id}` }],
      [{ text: "⬅️ رجوع", callback_data: "ad" }],
    ],
  ];
}

/* ---------------- panel views ---------------- */

async function counts() {
  const [files, groups, reqs] = await Promise.all([
    supabaseAdmin.from("bot_files").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("bot_groups").select("chat_id", { count: "exact", head: true }).eq("active", true),
    supabaseAdmin.from("bot_files").select("request_count"),
  ]);
  const totalReq = (reqs.data ?? []).reduce((a, r) => a + (r.request_count ?? 0), 0);
  return { files: files.count ?? 0, groups: groups.count ?? 0, requests: totalReq };
}

async function mainView(s: Settings, role: Role = "owner"): Promise<[string, any[][]]> {
  const c = await counts();
  const on = flag(s, "groups_enabled", true);
  const aiOn = flag(s, "ai_groups", true);
  const text =
    `🎛 <b>لوحة التحكم</b>${role === "admin" ? " (مشرف)" : ""}\n\n` +
    `📁 الملفات: <b>${c.files}</b>\n` +
    `👥 الجروبات: <b>${c.groups}</b>\n` +
    `📥 مرات الطلب: <b>${c.requests}</b>\n` +
    `الرد في الجروبات: ${on ? "🟢 مفعّل" : "🔴 متوقف"}\n` +
    `🤖 الذكاء الاصطناعي في الجروبات: ${aiOn ? "🟢 مفعّل" : "🔴 متوقف"}`;
  return [
    text,
    [
      [
        { text: "📁 الملفات", callback_data: "f:0" },
        { text: "➕ رفع ملف", callback_data: "u" },
      ],
      [
        { text: "👥 الجروبات", callback_data: "g:0" },
        { text: "📊 الإحصائيات", callback_data: "s" },
      ],
      role === "owner"
        ? [
            { text: "🤖 الذكاء الاصطناعي", callback_data: "ai" },
            { text: "⚙️ الإعدادات", callback_data: "st" },
          ]
        : [{ text: "🤖 الذكاء الاصطناعي", callback_data: "ai" }],
      ...(role === "owner" ? [[{ text: "👮 المشرفون", callback_data: "ad" }]] : []),
      [{ text: "🔎 استخبارات المصادر المفتوحة", callback_data: "osint" }],
      [{ text: "✖️ إغلاق", callback_data: "x" }],
    ],
  ];
}

async function filesView(page: number): Promise<[string, any[][]]> {
  const from = page * PAGE_SIZE;
  const { data, count } = await supabaseAdmin
    .from("bot_files")
    .select("id,name,file_type", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const kb: any[][] = (data ?? []).map((f) => [
    { text: `${typeLabel(f.file_type).split(" ")[0]} ${f.name}`.slice(0, 60), callback_data: `fv:${f.id}` },
  ]);
  const nav: any[] = [];
  if (page > 0) nav.push({ text: "➡️ السابق", callback_data: `f:${page - 1}` });
  if (page < pages - 1) nav.push({ text: "التالي ⬅️", callback_data: `f:${page + 1}` });
  if (nav.length) kb.push(nav);
  kb.push([{ text: "🏠 الرئيسية", callback_data: "m" }]);
  const text = total
    ? `📁 <b>الملفات</b> (${total}) — صفحة ${page + 1}/${pages}\nاختر ملفاً لعرض خياراته:`
    : `📁 لا توجد ملفات بعد.\nأرسل أي ملف هنا لرفعه.`;
  return [text, kb];
}

async function fileView(id: string): Promise<[string, any[][]]> {
  const { data: f } = await supabaseAdmin.from("bot_files").select("*").eq("id", id).maybeSingle();
  if (!f) return ["⚠️ الملف غير موجود (ربما حُذف).", [[{ text: "📁 الملفات", callback_data: "f:0" }]]];
  const text =
    `${typeLabel(f.file_type)}: <b>${escapeHtml(f.name)}</b>\n\n` +
    `الحجم: ${formatSize(f.file_size)}\n` +
    `مرات الطلب: ${f.request_count}\n` +
    `أُضيف: ${new Date(f.created_at).toISOString().slice(0, 10)}\n\n` +
    `أمر الطلب:\n<code>/get ${escapeHtml(f.name)}</code>`;
  return [
    text,
    [
      [
        { text: "📤 أرسله لي", callback_data: `fs:${f.id}` },
        { text: "✏️ إعادة تسمية", callback_data: `fr:${f.id}` },
      ],
      [{ text: "🗑 حذف", callback_data: `fd:${f.id}` }],
      [{ text: "⬅️ رجوع", callback_data: "f:0" }],
    ],
  ];
}

async function groupsView(page: number): Promise<[string, any[][]]> {
  const from = page * PAGE_SIZE;
  const { data, count } = await supabaseAdmin
    .from("bot_groups")
    .select("chat_id,title", { count: "exact" })
    .eq("active", true)
    .order("added_at", { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const kb: any[][] = (data ?? []).map((g) => [
    { text: `👥 ${g.title ?? g.chat_id}`.slice(0, 60), callback_data: `gv:${g.chat_id}` },
  ]);
  const nav: any[] = [];
  if (page > 0) nav.push({ text: "➡️ السابق", callback_data: `g:${page - 1}` });
  if (page < pages - 1) nav.push({ text: "التالي ⬅️", callback_data: `g:${page + 1}` });
  if (nav.length) kb.push(nav);
  kb.push([{ text: "🏠 الرئيسية", callback_data: "m" }]);
  const text = total
    ? `👥 <b>الجروبات</b> (${total}) — صفحة ${page + 1}/${pages}`
    : `👥 البوت ليس في أي جروب بعد.\nأضفه إلى جروبك من معلومات البوت ← إضافة إلى مجموعة.`;
  return [text, kb];
}

async function groupView(chatId: number, role: Role): Promise<[string, any[][]]> {
  const { data: g } = await supabaseAdmin.from("bot_groups").select("*").eq("chat_id", chatId).maybeSingle();
  if (!g) return ["⚠️ الجروب غير موجود.", [[{ text: "👥 الجروبات", callback_data: "g:0" }]]];
  const members = await tgSafe("getChatMemberCount", { chat_id: chatId });
  const text =
    `👥 <b>${escapeHtml(g.title ?? String(g.chat_id))}</b>\n\n` +
    `الأعضاء: ${members ?? "غير معروف"}\n` +
    `أُضيف: ${new Date(g.added_at).toISOString().slice(0, 10)}`;
  return [
    text,
    [
      ...(role === "owner" ? [[{ text: "🚪 إخراج البوت من الجروب", callback_data: `gl:${chatId}` }]] : []),
      [{ text: "⬅️ رجوع", callback_data: "g:0" }],
    ],
  ];
}

async function statsView(): Promise<[string, any[][]]> {
  const c = await counts();
  const { data: top } = await supabaseAdmin
    .from("bot_files")
    .select("name,request_count")
    .gt("request_count", 0)
    .order("request_count", { ascending: false })
    .limit(10);
  let text = `📊 <b>الإحصائيات</b>\n\nالملفات: ${c.files}\nالجروبات: ${c.groups}\nإجمالي الطلبات: ${c.requests}\n\n`;
  text += top?.length
    ? `🏆 <b>الأكثر طلباً:</b>\n` +
      top.map((f, i) => `${i + 1}. ${escapeHtml(f.name)} — ${f.request_count}`).join("\n")
    : "لم يُطلب أي ملف بعد.";
  return [text, [[{ text: "🏠 الرئيسية", callback_data: "m" }]]];
}

function settingsView(s: Settings): [string, any[][]] {
  const groupsOn = flag(s, "groups_enabled", true);
  const othersAdd = flag(s, "allow_others_add", false);
  const aiGroups = flag(s, "ai_groups", true);
  const aiPrivate = flag(s, "ai_private", true);
  const text =
    `⚙️ <b>الإعدادات</b>\n\n` +
    `• الرد على طلبات الجروبات: ${groupsOn ? "🟢 مفعّل" : "🔴 متوقف"}\n` +
    `• السماح لغيرك بإضافة البوت لجروبات: ${othersAdd ? "🟢 مسموح" : "🔒 ممنوع (يغادر تلقائياً)"}\n` +
    `• 🤖 الذكاء الاصطناعي في الجروبات: ${aiGroups ? "🟢 مفعّل" : "🔴 متوقف"}\n` +
    `• 🤖 الذكاء الاصطناعي في الخاص: ${aiPrivate ? "🟢 مفعّل" : "🔴 متوقف"}`;
  return [
    text,
    [
      [{ text: groupsOn ? "⏸ إيقاف الرد في الجروبات" : "▶️ تفعيل الرد في الجروبات", callback_data: "t:groups_enabled" }],
      [{ text: othersAdd ? "🔒 منع الآخرين من إضافة البوت" : "🔓 السماح للآخرين بإضافة البوت", callback_data: "t:allow_others_add" }],
      [{ text: aiGroups ? "⏸ إيقاف الذكاء الاصطناعي في الجروبات" : "▶️ تفعيل الذكاء الاصطناعي في الجروبات", callback_data: "t:ai_groups" }],
      [{ text: aiPrivate ? "⏸ إيقاف الذكاء الاصطناعي في الخاص" : "▶️ تفعيل الذكاء الاصطناعي في الخاص", callback_data: "t:ai_private" }],
      [{ text: "🏠 الرئيسية", callback_data: "m" }],
    ],
  ];
}

const UPLOAD_HELP =
  `➕ <b>رفع ملف</b>\n\n` +
  `أرسل الملف هنا (مستند، صورة، فيديو، صوت).\n` +
  `• اكتب اسم الملف في <b>التعليق</b> ليُحفظ مباشرة.\n` +
  `• أو أرسله بدون تعليق وسأطلب منك الاسم.\n\n` +
  `/cancel لإلغاء أي عملية.`;

/* ---------------- handlers ---------------- */

async function handleCallback(cq: any, s: Settings, role: Role | null) {
  const from: TgUser = cq.from;
  const chatId: number | undefined = cq.message?.chat?.id;
  const msgId: number | undefined = cq.message?.message_id;
  const data: string = cq.data ?? "";
  const [action = "", arg = ""] = [data.split(":")[0], data.split(":").slice(1).join(":")];
  if (!role || !chatId || !msgId || !canUseAction(role, action)) {
    await tgSafe("answerCallbackQuery", {
      callback_query_id: cq.id,
      text: role ? "🔒 هذا الخيار للمالك فقط" : "🔒 للمالك والمشرفين فقط",
      show_alert: true,
    });
    return;
  }
  let toast: string | undefined;

  switch (action) {
    case "osint":
      await tgSafe("answerCallbackQuery", { callback_query_id: cq.id });
      if (cq.message?.chat?.type === "private") await setState(from.id, "awaiting_research", {});
      await edit(chatId, msgId, RESEARCH_HELP, [[{ text: "🏠 الرئيسية", callback_data: "m" }]]);
      return;
    case "m":
      if ((await getState(from.id))?.state === "awaiting_research") await clearState(from.id);
      await edit(chatId, msgId, ...(await mainView(s, role)));
      break;
    case "ad":
      await edit(chatId, msgId, ...(await adminsView()));
      break;
    case "adn": {
      const { code } = await createAdminCode();
      const username = await botUsername(s);
      const link = username ? `https://t.me/${username}?start=${code}` : null;
      await send(
        chatId,
        `🔑 <b>كود مشرف جديد</b>\n\n<code>${code}</code>\n\n` +
          `أرسل هذا الكود للشخص، وعليه إرساله للبوت في الخاص.` +
          (link ? `\nأو يفتح هذا الرابط مباشرة:\n${link}` : "") +
          `\n\n⏳ صالح لمرة واحدة ولمدة ${ADMIN_CODE_TTL_HOURS} ساعة.`,
        { reply_markup: { inline_keyboard: [[{ text: "👮 المشرفون", callback_data: "ad" }]] } },
      );
      toast = "تم إنشاء الكود";
      break;
    }
    case "adv":
      await edit(chatId, msgId, ...(await adminView(Number(arg))));
      break;
    case "adr":
      await edit(chatId, msgId, `🗑 هل تريد إزالة هذا المشرف؟`, [
        [
          { text: "✅ نعم", callback_data: `adry:${arg}` },
          { text: "❌ لا", callback_data: `adv:${arg}` },
        ],
      ]);
      break;
    case "adry":
      await supabaseAdmin.from("bot_admins").delete().eq("user_id", Number(arg));
      await clearState(Number(arg));
      await tgSafe("sendMessage", { chat_id: Number(arg), text: "ℹ️ تمت إزالتك من مشرفي البوت." });
      toast = "تمت الإزالة";
      await edit(chatId, msgId, ...(await adminsView()));
      break;
    case "f":
      await edit(chatId, msgId, ...(await filesView(Number(arg) || 0)));
      break;
    case "fv":
      await edit(chatId, msgId, ...(await fileView(arg)));
      break;
    case "fs": {
      const { data: f } = await supabaseAdmin.from("bot_files").select("*").eq("id", arg).maybeSingle();
      if (f) await sendStoredFile(chatId, f);
      else toast = "الملف غير موجود";
      break;
    }
    case "fr": {
      const { data: f } = await supabaseAdmin.from("bot_files").select("name").eq("id", arg).maybeSingle();
      if (!f) {
        toast = "الملف غير موجود";
        break;
      }
      await setState(from.id, "renaming", { id: arg });
      await send(chatId, `✏️ أرسل الاسم الجديد للملف <b>${escapeHtml(f.name)}</b>\nأو /cancel للإلغاء.`);
      break;
    }
    case "fd": {
      const { data: f } = await supabaseAdmin.from("bot_files").select("name").eq("id", arg).maybeSingle();
      if (!f) {
        toast = "الملف غير موجود";
        break;
      }
      await edit(chatId, msgId, `🗑 هل تريد حذف <b>${escapeHtml(f.name)}</b> نهائياً؟`, [
        [
          { text: "✅ نعم، احذف", callback_data: `fdy:${arg}` },
          { text: "❌ لا", callback_data: `fv:${arg}` },
        ],
      ]);
      break;
    }
    case "fdy":
      await supabaseAdmin.from("bot_files").delete().eq("id", arg);
      toast = "تم الحذف";
      await edit(chatId, msgId, ...(await filesView(0)));
      break;
    case "u":
      await edit(chatId, msgId, UPLOAD_HELP, [[{ text: "🏠 الرئيسية", callback_data: "m" }]]);
      break;
    case "g":
      await edit(chatId, msgId, ...(await groupsView(Number(arg) || 0)));
      break;
    case "gv":
      await edit(chatId, msgId, ...(await groupView(Number(arg), role)));
      break;
    case "gl":
      await edit(chatId, msgId, `🚪 هل تريد إخراج البوت من هذا الجروب؟`, [
        [
          { text: "✅ نعم", callback_data: `gly:${arg}` },
          { text: "❌ لا", callback_data: `gv:${arg}` },
        ],
      ]);
      break;
    case "gly":
      await tgSafe("leaveChat", { chat_id: Number(arg) });
      await supabaseAdmin.from("bot_groups").update({ active: false }).eq("chat_id", Number(arg));
      toast = "غادر البوت الجروب";
      await edit(chatId, msgId, ...(await groupsView(0)));
      break;
    case "s":
      await edit(chatId, msgId, ...(await statsView()));
      break;
    case "st":
      await edit(chatId, msgId, ...settingsView(s));
      break;
    case "t": {
      const DEFAULTS: Record<string, boolean> = {
        groups_enabled: true,
        allow_others_add: false,
        ai_groups: true,
        ai_private: true,
      };
      if (!(arg in DEFAULTS)) break;
      const def = DEFAULTS[arg] ?? false;
      const next = !flag(s, arg, def);
      await setSetting(arg, next ? "1" : "0");
      s[arg] = next ? "1" : "0";
      toast = "تم الحفظ";
      await edit(chatId, msgId, ...settingsView(s));
      break;
    }
    case "ai": {
      const aiOn = flag(s, "ai_private", true);
      await edit(
        chatId,
        msgId,
        `🤖 <b>الذكاء الاصطناعي</b>\n\n` +
          `<b>هنا في الخاص:</b> ${aiOn ? "اكتب أي سؤال مباشرة وسأجيبك فوراً." : "متوقف — يفعّله المالك من الإعدادات."}\n` +
          `ويمكنك أيضاً: <code>/ai سؤالك</code>\n\n` +
          `<b>في الجروبات:</b> ${flag(s, "ai_groups", true) ? "مفعّل" : "متوقف"}\n` +
          `• <code>/ai سؤالك</code>\n• أو ذكر البوت في الرسالة\n• أو الرد على جواب البوت`,
        [
          ...(role === "owner" ? [[{ text: "⚙️ الإعدادات", callback_data: "st" }]] : []),
          [{ text: "🏠 الرئيسية", callback_data: "m" }],
        ],
      );
      break;
    }
    case "vfa":
    case "vfb": {
      const uid = Number(arg);
      const { data: u } = await supabaseAdmin.from("bot_users").select("*").eq("user_id", uid).maybeSingle();
      if (!u) {
        toast = "المستخدم غير موجود";
        break;
      }
      const who = `${escapeHtml(displayName(u))}\nالرقم: <code>${escapeHtml(u.phone ?? "—")}</code>`;
      if (action === "vfb") {
        await supabaseAdmin.from("bot_users").update({ status: "banned", updated_at: new Date().toISOString() }).eq("user_id", uid);
        await tgSafe("sendMessage", { chat_id: uid, text: "⛔ تم حظرك من استخدام هذا البوت.", reply_markup: { remove_keyboard: true } });
        await edit(chatId, msgId, `⛔ <b>تم الحظر</b>\n\n${who}`, [[{ text: "↩️ إلغاء الحظر وقبول", callback_data: `vfa:${uid}` }]]);
        toast = "تم الحظر";
        break;
      }
      const code = makeAdminCode(crypto.getRandomValues(new Uint8Array(8)));
      await supabaseAdmin
        .from("bot_users")
        .update({ status: "approved", verify_code: code, updated_at: new Date().toISOString() })
        .eq("user_id", uid);
      await tgSafe("sendMessage", {
        chat_id: uid,
        text: `✅ تمت الموافقة على طلبك.\n\nكود التحقق الخاص بك:\n<code>${code}</code>\n\nأرسل الكود هنا لإكمال التحقق.`,
        parse_mode: "HTML",
        reply_markup: { remove_keyboard: true },
      });
      await edit(chatId, msgId, `✅ <b>تم القبول</b> وأُرسل له كود التحقق <code>${code}</code>\n\n${who}`, [[{ text: "⛔ حظر", callback_data: `vfb:${uid}` }]]);
      toast = "تم القبول";
      break;
    }
    case "x":
      await tgSafe("deleteMessage", { chat_id: chatId, message_id: msgId });
      break;
  }
  await tgSafe("answerCallbackQuery", { callback_query_id: cq.id, text: toast });
}

async function handleOwnerPrivate(msg: any, s: Settings, role: Role) {
  const chatId: number = msg.chat.id;
  const from: TgUser = msg.from;
  const cmd = parseCommand(msg.text, s.bot_username ?? null);

  if (cmd) {
    switch (cmd.cmd) {
      case "osint":
        if (!cmd.args) {
          await setState(from.id, "awaiting_research", {});
          await send(chatId, RESEARCH_HELP);
          return;
        }
        await answerWithResearch(chatId, from.id, cmd.args, role);
        return;
      case "start":
      case "panel":
      case "menu": {
        await clearState(from.id);
        const [text, kb] = await mainView(s, role);
        await send(chatId, text, { reply_markup: { inline_keyboard: kb } });
        return;
      }
      case "cancel":
        await clearState(from.id);
        await send(chatId, "تم الإلغاء ✅", {
          reply_markup: { inline_keyboard: [[{ text: "🏠 لوحة التحكم", callback_data: "m" }]] },
        });
        return;
      case "get": {
        if (!cmd.args) return void (await send(chatId, "اكتب: <code>/get اسم الملف</code>"));
        const f = await findFileByName(cmd.args);
        if (f) await sendStoredFile(chatId, f);
        else await send(chatId, `❌ لا يوجد ملف بالاسم <b>${escapeHtml(cmd.args)}</b>`);
        return;
      }
      case "ai":
      case "ask": {
        const ask = getAiAsk(msg, s.bot_username ?? null);
        if (!ask?.question) return void (await send(chatId, "اكتب سؤالك بعد الأمر، مثال:\n<code>/ai ما هو الذكاء الاصطناعي؟</code>"));
        await answerWithAi(chatId, ask.question, ask.context, msg.message_id);
        return;
      }
      case "files":
      case "list": {
        const [text, kb] = await filesView(0);
        await send(chatId, text, { reply_markup: { inline_keyboard: kb } });
        return;
      }
      default:
        await send(chatId, "أمر غير معروف. استخدم /start لفتح لوحة التحكم.");
        return;
    }
  }

  const file = extractFile(msg);
  if (file) {
    const caption = (msg.caption ?? "").trim();
    if (caption) {
      const ok = await saveFile(chatId, file, caption);
      if (!ok) await setState(from.id, "awaiting_name", { file });
      else await clearState(from.id);
      return;
    }
    await setState(from.id, "awaiting_name", { file });
    const hint = file.suggested_name
      ? `\n\nأو اضغط الزر لاستخدام اسمه الأصلي.`
      : "";
    await send(chatId, `📥 تم استلام ${typeLabel(file.file_type)}.\n✍️ أرسل الآن <b>الاسم</b> الذي سيُطلب به الملف.${hint}\n\n/cancel للإلغاء.`, {
      reply_markup: file.suggested_name
        ? { inline_keyboard: [[{ text: `📝 ${file.suggested_name}`.slice(0, 60), callback_data: "un" }]] }
        : undefined,
    });
    return;
  }

  if (typeof msg.text === "string") {
    const state = await getState(from.id);
    if (state?.state === "awaiting_research") {
      if (!researchQuerySchema.safeParse(msg.text).success) {
        await send(chatId, "أرسل موضوعاً بين 3 و500 حرف، أو /cancel للإلغاء.");
        return;
      }
      await clearState(from.id);
      await answerWithResearch(chatId, from.id, msg.text, role);
      return;
    }
    if (state?.state === "awaiting_name") {
      const ok = await saveFile(chatId, (state.payload as any).file, msg.text);
      if (ok) await clearState(from.id);
      return;
    }
    if (state?.state === "renaming") {
      const id = (state.payload as any).id as string;
      const err = validateName(msg.text);
      if (err) return void (await send(chatId, `⚠️ ${err}`));
      const name = msg.text.trim().replace(/\s+/g, " ");
      const existing = await findFileByName(name);
      if (existing && existing.id !== id) {
        return void (await send(chatId, `⚠️ الاسم <b>${escapeHtml(name)}</b> مستخدم. أرسل اسماً آخر أو /cancel.`));
      }
      await supabaseAdmin.from("bot_files").update({ name, name_key: normalizeName(name) }).eq("id", id);
      await clearState(from.id);
      await send(chatId, `✅ تمت إعادة التسمية إلى <b>${escapeHtml(name)}</b>`, {
        reply_markup: { inline_keyboard: [[{ text: "📁 عرض الملف", callback_data: `fv:${id}` }]] },
      });
      return;
    }
    if (flag(s, "ai_private", true)) {
      const replied = msg.reply_to_message;
      const context = (replied?.text ?? replied?.caption ?? "").trim() || null;
      await answerWithAi(chatId, msg.text, context, msg.message_id);
      return;
    }
    await send(chatId, "أرسل ملفاً لرفعه، أو /start لفتح لوحة التحكم.");
  }
}

async function handleGroupMessage(msg: any, s: Settings) {
  const chat = msg.chat;
  await supabaseAdmin.from("bot_groups").upsert({
    chat_id: chat.id,
    title: chat.title ?? null,
    chat_type: chat.type,
    active: true,
    last_seen_at: new Date().toISOString(),
  });
  if (!flag(s, "groups_enabled", true)) return;

  const username = await botUsername(s);
  const replyTo = msg.message_id;
  const reply = (text: string) =>
    send(chat.id, text, { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } });

  const ask = getAiAsk(msg, username);
  if (ask) {
    if (!flag(s, "ai_groups", true)) {
      if (parseCommand(msg.text, username)) await reply("🔴 الذكاء الاصطناعي متوقف حالياً في الجروبات.");
      return;
    }
    if (!ask.question) return void (await reply(AI_HELP_GROUP));
    await answerWithAi(chat.id, ask.question, ask.context, replyTo);
    return;
  }

  const cmd = parseCommand(msg.text, username);
  if (!cmd) return;

  if (cmd.cmd === "osint") {
    const role = await resolveRole(msg.from, s);
    if (!canResearch(role)) return void (await reply("🔒 البحث الموثق متاح للمالك والمشرفين فقط."));
    if (!cmd.args) return void (await reply(RESEARCH_HELP));
    await answerWithResearch(chat.id, msg.from.id, cmd.args, role);
    return;
  }

  if (cmd.cmd === "get") {
    if (!cmd.args) return void (await reply("اكتب اسم الملف بعد الأمر، مثال:\n<code>/get اسم الملف</code>"));
    const f = await findFileByName(cmd.args);
    if (f) {
      await sendStoredFile(chat.id, f, replyTo);
      await supabaseAdmin.rpc("bot_record_request", { _file_id: f.id });
      return;
    }
    const similar = await searchFiles(cmd.args);
    await reply(
      `❌ لا يوجد ملف بالاسم <b>${escapeHtml(cmd.args)}</b>` +
        (similar.length
          ? `\n\nهل تقصد:\n` + similar.map((x) => `<code>/get ${escapeHtml(x.name)}</code>`).join("\n")
          : ""),
    );
    return;
  }
  if (cmd.cmd === "list" || cmd.cmd === "files") {
    const { data } = await supabaseAdmin.from("bot_files").select("name").order("name").limit(60);
    if (!data?.length) return void (await reply("لا توجد ملفات متاحة حالياً."));
    await reply(`📁 <b>الملفات المتاحة:</b>\n\n` + data.map((x) => `• <code>${escapeHtml(x.name)}</code>`).join("\n") + `\n\nاطلب أي ملف بـ <code>/get الاسم</code>`);
    return;
  }
  if (cmd.cmd === "start" || cmd.cmd === "help") {
    await reply("👋 لطلب ملف اكتب:\n<code>/get اسم الملف</code>\n\nولعرض الملفات المتاحة: /list\n\n🤖 وللسؤال الذكي: <code>/ai سؤالك</code>");
  }
}

async function handleMyChatMember(upd: any, s: Settings) {
  const chat = upd.chat;
  if (chat.type !== "group" && chat.type !== "supergroup") return;
  const status: string = upd.new_chat_member?.status;
  const joined = status === "member" || status === "administrator";
  if (joined) {
    const wasIn = ["member", "administrator"].includes(upd.old_chat_member?.status);
    if (!wasIn && !flag(s, "allow_others_add", false) && !isOwnerUser(upd.from, s.owner_id ?? null)) {
      await tgSafe("sendMessage", { chat_id: chat.id, text: "🔒 هذا البوت خاص، لا يمكن إضافته إلا من قِبل المالك." });
      await tgSafe("leaveChat", { chat_id: chat.id });
      return;
    }
    await supabaseAdmin.from("bot_groups").upsert({
      chat_id: chat.id,
      title: chat.title ?? null,
      chat_type: chat.type,
      active: true,
      last_seen_at: new Date().toISOString(),
    });
    if (!wasIn) {
      await tgSafe("sendMessage", {
        chat_id: chat.id,
        text: "👋 أهلاً! لطلب ملف اكتب:\n/get اسم الملف\n\nولعرض الملفات: /list\n\n🤖 وللسؤال الذكي: /ai سؤالك",
      });
    }
  } else {
    await supabaseAdmin.from("bot_groups").update({ active: false }).eq("chat_id", chat.id);
  }
}

/* ---------------- identity check ---------------- */

async function isUserBanned(userId: number): Promise<boolean> {
  const { data } = await supabaseAdmin.from("bot_users").select("status").eq("user_id", userId).maybeSingle();
  return isBlocked(data?.status);
}

/**
 * Identity check for people who are not the owner or an admin.
 * Returns true when the message was fully handled here.
 */
async function handleIdentityCheck(msg: any, s: Settings): Promise<boolean> {
  const from = msg.from as TgUser & { first_name?: string };
  const chatId: number = msg.chat.id;
  const { data: existing } = await supabaseAdmin.from("bot_users").select("*").eq("user_id", from.id).maybeSingle();
  const count = (existing?.message_count ?? 0) + 1;
  const status = existing?.status ?? "new";
  await supabaseAdmin.from("bot_users").upsert({
    user_id: from.id,
    username: from.username ?? null,
    first_name: from.first_name ?? null,
    message_count: count,
    status,
    updated_at: new Date().toISOString(),
  });

  if (isBlocked(status)) return true; // banned: ignore silently

  // Admin codes keep working for anyone not banned.
  if (extractAdminCode(msg.text, s.bot_username ?? null) && status !== "approved") return false;

  if (msg.contact) {
    if (!isOwnContact(msg.contact, from.id)) {
      await send(chatId, "⚠️ أرسل رقمك أنت عبر زر «📱 مشاركة رقمي» وليس جهة اتصال أخرى.");
      return true;
    }
    if (status === "pending" || status === "approved" || status === "verified") {
      await send(chatId, "تم استلام رقمك مسبقاً ✅", { reply_markup: { remove_keyboard: true } });
      return true;
    }
    const phone = String(msg.contact.phone_number ?? "");
    await supabaseAdmin
      .from("bot_users")
      .update({ status: "pending", phone, updated_at: new Date().toISOString() })
      .eq("user_id", from.id);
    await send(chatId, "⏳ شكراً، تم إرسال رقمك للمالك للمراجعة. سيصلك الرد هنا.", {
      reply_markup: { remove_keyboard: true },
    });
    if (s.owner_id) {
      await tgSafe("sendMessage", {
        chat_id: Number(s.owner_id),
        parse_mode: "HTML",
        text:
          `🛡 <b>طلب تحقق جديد</b>\n\n` +
          `الاسم: ${escapeHtml(from.first_name ?? "—")}\n` +
          `المعرّف: ${from.username ? "@" + escapeHtml(from.username) : "—"}\n` +
          `رقم الحساب: <code>${from.id}</code>\n` +
          `الهاتف: <code>${escapeHtml(phone)}</code>`,
        reply_markup: {
          inline_keyboard: [[
            { text: "✅ قبول (إرسال كود)", callback_data: `vfa:${from.id}` },
            { text: "⛔ حظر", callback_data: `vfb:${from.id}` },
          ]],
        },
      });
    }
    return true;
  }

  if (status === "pending") {
    await send(chatId, "⏳ طلبك قيد المراجعة من المالك، انتظر الرد من فضلك.");
    return true;
  }

  if (status === "approved") {
    if (matchesVerifyCode(msg.text, existing?.verify_code ?? null)) {
      await supabaseAdmin
        .from("bot_users")
        .update({ status: "verified", verified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("user_id", from.id);
      await send(chatId, "✅ تم التحقق من هويتك بنجاح.\n\nلطلب ملف استخدم <code>/get اسم الملف</code> داخل الجروب.");
    } else {
      await send(chatId, "🔑 أرسل كود التحقق الذي وصلك لإكمال التحقق.");
    }
    return true;
  }

  if (shouldAskForContact(status, count)) {
    await send(chatId, "🛡 للتحقق من هويتك، اضغط الزر بالأسفل لمشاركة رقم هاتفك.", {
      reply_markup: {
        keyboard: [[{ text: "📱 مشاركة رقمي", request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
    return true;
  }
  return false;
}

export async function handleUpdate(update: any) {
  // Telegram retries deliveries; process each update id once.
  const { error: dupErr } = await supabaseAdmin.from("bot_updates").insert({ update_id: update.update_id });
  if (dupErr) {
    if (dupErr.code === "23505") return;
    throw dupErr;
  }

  const s = await loadSettings();

  // Lock the owner's numeric id the first time the owner username writes to the bot.
  const actor: TgUser | undefined = update.message?.from ?? update.callback_query?.from;
  if (!s.owner_id && actor && isOwnerUser(actor, null)) {
    await setSetting("owner_id", String(actor.id));
    s.owner_id = String(actor.id);
  }

  if (update.my_chat_member) return handleMyChatMember(update.my_chat_member, s);

  if (update.callback_query) {
    const cq = update.callback_query;
    // "un" = use the original file name for the pending upload
    const role = await resolveRole(cq.from, s);
    if (cq.data === "un" && role) {
      const state = await getState(cq.from.id);
      const file = (state?.payload as any)?.file as StoredFile | undefined;
      await tgSafe("answerCallbackQuery", { callback_query_id: cq.id });
      if (state?.state === "awaiting_name" && file?.suggested_name) {
        const ok = await saveFile(cq.message.chat.id, file, file.suggested_name);
        if (ok) await clearState(cq.from.id);
      }
      return;
    }
    return handleCallback(cq, s, role);
  }

  const msg = update.message;
  if (!msg?.chat) return;

  if (msg.chat.type === "private") {
    const role = await resolveRole(msg.from, s);
    if (!role) {
      if (msg.from && (await handleIdentityCheck(msg, s))) return;
      const code = extractAdminCode(msg.text, s.bot_username ?? null);
      if (code && msg.from) return void (await redeemAdminCode(msg.chat.id, msg.from, code, s));
      await send(msg.chat.id, "🔒 هذا البوت خاص بالمالك والمشرفين فقط.\n\nلطلب ملف استخدم الأمر <code>/get اسم الملف</code> داخل الجروب.\nإذا لديك كود مشرف، أرسله هنا.");
      return;
    }
    return handleOwnerPrivate(msg, s, role);
  }

  if (msg.chat.type === "group" || msg.chat.type === "supergroup") {
    if (msg.from && (await isUserBanned(msg.from.id))) return;
    if (msg.migrate_to_chat_id) {
      await supabaseAdmin.from("bot_groups").update({ active: false }).eq("chat_id", msg.chat.id);
      return;
    }
    return handleGroupMessage(msg, s);
  }
}
