// Fast AI answers for the Telegram bot through the Lovable AI Gateway. Server-only.
import { generateResponse, GatewayError, PaymentRequiredError, RateLimitError } from "@lovable.dev/ai-gateway";

const MODEL = "openai/gpt-6-luna";

const INSTRUCTIONS =
  "أنت مساعد ذكي داخل بوت تيليجرام اسمه «إدارة التقني». " +
  "أجب بإيجاز ووضوح وبلغة السؤال (العربية افتراضياً). " +
  "اكتب نصاً عادياً بدون تنسيق Markdown (لا تستخدم ** أو # أو ```). " +
  "استخدم أسطراً قصيرة ونقاطاً بسيطة عند الحاجة.";

export type AiResult = { ok: true; text: string } | { ok: false; reason: "credits" | "busy" | "error" };

export async function askAi(question: string, context: string | null): Promise<AiResult> {
  const prompt = context ? `الرسالة التي يرد عليها المستخدم:\n${context}\n\nسؤال المستخدم:\n${question}` : question;
  try {
    const res = await generateResponse({
      model: MODEL,
      instructions: INSTRUCTIONS,
      input: prompt,
      reasoning: { effort: "none" },
      max_output_tokens: 1200,
    });
    const parts: string[] = [];
    for (const item of res.output ?? []) {
      if (item.type !== "message") continue;
      for (const c of item.content ?? []) if (c.type === "output_text") parts.push(c.text);
    }
    const text = parts.join("\n").trim();
    return text ? { ok: true, text } : { ok: false, reason: "error" };
  } catch (e) {
    if (e instanceof GatewayError) {
      console.error("AI request failed", e.code, e.httpStatus, e.ids);
      if (e instanceof PaymentRequiredError) return { ok: false, reason: "credits" };
      if (e instanceof RateLimitError) return { ok: false, reason: "busy" };
      return { ok: false, reason: "error" };
    }
    throw e;
  }
}
