import { sendRefunds, type RefundToSend } from "../../../packages/utils/src/bagCountRefund.ts";
import { adminClient, stripeConfigured, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { refundSender } from "../_shared/orderRefunds.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// An admin sends money back on a laundry order.
//   { orderId, cents, reason, note, requestId }
// The database decides whether it's allowed and writes it down before Stripe hears about it.
// `requestId` is made once per refund on the phone. The same one again is the same refund.

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const text = (v: unknown) => (typeof v === "string" ? v : null);

serve("refund-order", async (req) => {
  const limited = await rateLimit(req, "refund-order");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in again" }, 401);
    const { data: profile } = await adminClient.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
    if (profile?.is_admin !== true) return json({ ok: false, message: "Only an admin can do this" }, 403);

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    const orderId = text(body?.orderId), requestId = text(body?.requestId);
    if (!orderId || !UUID.test(orderId) || !requestId || !UUID.test(requestId) || !Number.isInteger(body?.cents)) {
      return json({ ok: false, message: "An order and an amount are required" }, 400);
    }
    if (!stripeConfigured()) return json({ ok: false, message: "Payments aren't set up, so nothing was refunded" }, 503);

    const { data, error } = await adminClient.rpc("start_order_refund", {
      p_order: orderId, p_cents: body?.cents, p_reason: text(body?.reason), p_note: text(body?.note), p_admin: user.id, p_request: requestId,
    });
    // A one-word hint marks a reason we wrote for a person to read. Postgres writes sentences.
    if (error?.hint && /^[a-z]+$/.test(error.hint)) return json({ ok: false, message: error.message }, 409);
    if (error) throw new Error(error.message);

    const { failure, unknown } = await sendRefunds((data ?? []) as RefundToSend[], refundSender("order refund"));
    if (failure) return json({ ok: false, message: `Stripe didn't send it: ${failure}` }, 502);
    if (unknown) return json({ ok: false, message: "Stripe didn't answer. Try again. It can't be sent twice." }, 503);
    return json({ ok: true });
  } catch (error) {
    caught(req, error);
    console.error("refund-order", error instanceof Error ? error.message : error);
    return json({ ok: false, message: "That didn't go through. Try again. A refund can't be sent twice." }, 500);
  }
});
