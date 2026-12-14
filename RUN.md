# نسخة احتياطية — بوت تيليجرام @altekaniammarbot

هذه نسخة كاملة من كود البوت كما هو في المشروع، مع ملف قاعدة البيانات وأوامر التشغيل.

## ماذا في داخلها

| المسار | الوصف |
| --- | --- |
| `src/lib/bot/handler.server.ts` | كل منطق البوت: أوامر المالك، الملفات، الجروبات، التحقق من الهوية، اللوحة |
| `src/lib/bot/logic.ts` | القواعد الصرفة (بدون شبكة ولا قاعدة بيانات) + `logic.test.ts` اختباراتها |
| `src/lib/bot/telegram.server.ts` | نداءات واجهة تيليجرام عبر بوابة الموصلات، وسر الـ webhook |
| `src/lib/bot/ai.server.ts` | ردود الذكاء الاصطناعي (أمر `/ai`) |
| `src/lib/bot/osint.server.ts` + `osint.ts` + `osint.test.ts` | أمر البحث `/osint` عبر Firecrawl |
| `src/routes/api/public/telegram/webhook.ts` | نقطة الاستقبال `/api/public/telegram/webhook` |
| `src/integrations/supabase/` | عملاء قاعدة البيانات (تُنشأ آلياً) |
| `drizzle/migrations/0000_telegram_bot_tables.sql` | جداول البوت: `bot_settings`, `bot_files`, `bot_groups`, `bot_updates`, `bot_users`, `bot_admins`, `bot_admin_codes`, `bot_state` |
| `src/`, `public/`, `supabase/` | بقية المشروع (الواجهة، الإعدادات) |
| `package.json`, `bun.lock`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js` | إعدادات التشغيل والاختبارات |

## التشغيل

```sh
bun install        # أو: npm install
bun run dev        # أو: npm run dev   → http://localhost:8080
bun test           # اختبارات قواعد البوت
```

## المتغيرات المطلوبة (أسرار، لا توضع في المستودع)

| الاسم | الغرض |
| --- | --- |
| `LOVABLE_API_KEY` | مفتاح بوابة الموصلات، لازم لكل نداء تيليجرام |
| `TELEGRAM_API_KEY_1` | مفتاح اتصال بوت **@altekaniammarbot** (هو المستخدم في الكود) |
| `TELEGRAM_API_KEY` | مفتاح اتصال البوت الآخر @acbarsyriafobot — غير مستخدم في الكود |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | قاعدة بيانات البوت (جداولها مسموحة لـ `service_role` فقط) |
| `FIRECRAWL_API_KEY` | أمر `/osint` فقط |
| `LOVABLE_CRON_SECRET` | جداول/تنظيمات مجدولة |

`src/lib/bot/telegram.server.ts` يستخدم `TELEGRAM_API_KEY_1` حصراً. لو أردت بوتاً آخر، بدّل الاسم في ذلك الملف.

## ربط الـ webhook

البوت يستقبل الرسائل من نقطة `/api/public/telegram/webhook`. سرّ التحقق يُحسب من `TELEGRAM_API_KEY_1`:
`SHA-256("telegram-webhook:" + TELEGRAM_API_KEY_1)` بصيغة base64url.

```sh
TELEGRAM_WEBHOOK_SECRET=$(node -e "console.log(require('crypto').createHash('sha256').update('telegram-webhook:' + process.env.TELEGRAM_API_KEY_1).digest('base64url'))")

curl -sS 'https://connector-gateway.lovable.dev/telegram/setWebhook' \
  -H "Authorization: Bearer $LOVABLE_API_KEY" \
  -H "X-Connection-Api-Key: $TELEGRAM_API_KEY_1" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://<عنوان-مشروعك>/api/public/telegram/webhook","secret_token":"'"$TELEGRAM_WEBHOOK_SECRET"'","allowed_updates":["message","edited_message"]}'
```

للتأكد من الربط:

```sh
curl -sS 'https://connector-gateway.lovable.dev/telegram/getWebhookInfo' \
  -H "Authorization: Bearer $LOVABLE_API_KEY" \
  -H "X-Connection-Api-Key: $TELEGRAM_API_KEY_1" -H 'Content-Type: application/json' -d '{}'
```

## حماية التحقق من الهوية (كما هي الآن)

1. المستخدم الجديد يرسل رسالتين → البوت يطلب منه مشاركة رقم الهاتف (زر `request_contact`).
2. الرقم يصل المالك `@ammran` مع زرّين: **قبول** (يعطي المستخدم كود تحقق) و**حظر**.
3. الحظر دائم في الخاص والجروبات، ويمكن التراجع عنه من زر «إلغاء الحظر وقبول».

القواعد في `src/lib/bot/logic.ts`: `VERIFY_AFTER_MESSAGES = 2`، `shouldAskForContact`، `isBlocked`، `matchesVerifyCode`.

## ملاحظات

- `.env` في هذه النسخة فيه مفتاح الواجهة العام (publishable) فقط — لا أسرار حقيقية.
- الجداول محمية بـ RLS بلا سياسات، فلا وصول لها من المتصفح.
- الملفات المرفوعة إلى البوت مخزّنة في `bot_files` (اسم + `file_id` على تيليجرام)، وليست ملفات داخل المشروع.
