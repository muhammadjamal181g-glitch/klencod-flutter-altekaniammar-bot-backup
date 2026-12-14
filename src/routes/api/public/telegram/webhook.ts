import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/telegram/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { deriveWebhookSecret, safeEqual } = await import("@/lib/bot/telegram.server");
        const expected = await deriveWebhookSecret();
        const actual = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
        if (!safeEqual(actual, expected)) return new Response("Unauthorized", { status: 401 });

        let update: { update_id?: unknown };
        try {
          update = await request.json();
        } catch {
          return Response.json({ ok: true, ignored: true });
        }
        if (typeof update?.update_id !== "number") return Response.json({ ok: true, ignored: true });

        try {
          const { handleUpdate } = await import("@/lib/bot/handler.server");
          await handleUpdate(update);
        } catch (e) {
          // Log and acknowledge so Telegram doesn't retry the same update forever.
          console.error("Telegram update failed", e);
        }
        return Response.json({ ok: true });
      },
    },
  },
});
