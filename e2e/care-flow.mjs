import { anonHeaders, describeResponse, request, saveAddress, svcHeaders, userHeaders } from "./lib.mjs";

/**
 * Laundry that came home wrong, against the real rules: a free rewash that WashHQ counts without charging, then a
 * refund when it still isn't right, and a damage claim an admin answers. Local only, with switches that are off for everyone.
 */
export async function runCareFlow(ctx) {
  const { env } = ctx;
  const svc = svcHeaders(env);
  const back = { Prefer: "return=representation" };
  const rest = (path, init = {}, headers = svc) => request(`${env.url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } });
  const rpc = (name, body, headers) => rest(`rpc/${name}`, { method: "POST", body }, headers);
  const person = async (name, role) => {
    const email = `e2e+care-${name}-${Date.now()}@rapidual-test.example`, password = `${crypto.randomUUID()}Aa1!`;
    const made = await request(`${env.url}/auth/v1/admin/users`, { method: "POST", headers: svc, body: { email, password, email_confirm: true, user_metadata: { full_name: `E2E ${name}` } } });
    const id = made.body?.id;
    if (!id) { ctx.assert(`care: ${name} account`, false, describeResponse(made)); return null; }
    ctx.users.push({ id, email, password });
    if (role) await rest(`profiles?id=eq.${id}`, { method: "PATCH", body: { [role]: true } });
    const signed = await request(`${env.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: anonHeaders(env), body: { email, password } });
    return { id, h: userHeaders(env, signed.body?.access_token) };
  };
  const setting = (value) => rest("app_settings?key=eq.laundry_care", { method: "PATCH", body: { value: { hours: 48, damage_cents: 10000, damage_days: 30, outtake: false, bag_times: false, ...value } } });
  const home = async (orderId) => {
    for (const custody of ["picked_up", "at_washhq", "counted", "washing", "ready", "out_for_delivery", "delivered"]) await rest(`bags?order_id=eq.${orderId}`, { method: "PATCH", body: { custody } });
    await rest(`stops?order_id=eq.${orderId}`, { method: "PATCH", body: { status: "completed", completed_at: new Date().toISOString() } });
    return (await rest(`orders?id=eq.${orderId}&select=stage`)).body?.[0]?.stage;
  };
  const customer = await person("customer"), wash = await person("washhq", "is_washhq"), admin = await person("admin", "is_admin");
  if (!customer || !wash || !admin) return;
  const addressId = await saveAddress(ctx, customer.h, customer.id);
  if (!addressId) return;
  try {
    const slot = (await rpc("available_pickup_days", { p_address: addressId, p_count: 1 }, customer.h)).body?.[0];
    const order = (await rest("orders", { method: "POST", headers: back, body: { user_id: customer.id, address_id: addressId, bag_count: 2, scheduled_for: slot?.starts_at, route_id: slot?.route_id, preferences: {} } })).body?.[0];
    await rest(`orders?id=eq.${order?.id}`, { method: "PATCH", body: { payment_status: "paid", paid: true, amount_cents: 1300, counted_at: new Date().toISOString(), stripe_payment_intent_id: `pi_e2e_${Date.now()}` } });
    const stage = await home(order?.id);
    ctx.assert("care: the laundry came home", stage === "delivered", String(stage));
    ctx.assert("care: nothing to ask for while it's off", (await rpc("care_options", { p_order: order.id }, customer.h)).body === null);
    await setting({ enabled: true });
    const can = (await rpc("care_options", { p_order: order.id }, customer.h)).body;
    ctx.assert("care: a rewash, a refund, or damage", can?.can_rewash && can.can_refund && can.can_claim_damage && can.refund_cents === 1300, JSON.stringify(can));

    const again = await rpc("book_rewash", { p_order: order.id, p_starts_at: slot.starts_at, p_bags: 1, p_note: "Stain on a collar" }, customer.h);
    const rewash = (await rest(`orders?id=eq.${again.body}&select=paid,amount_cents,rewash_of`)).body?.[0];
    ctx.assert("care: a free rewash is a real pickup with nothing to pay", rewash?.paid === true && rewash.amount_cents === 0 && rewash.rewash_of === order.id, describeResponse(again));
    ctx.assert("care: WashHQ sees what to look for", (await rpc("rewash_notes", {}, wash.h)).body?.some((n) => n.order_id === again.body && n.note === "Stain on a collar"));
    ctx.assert("care: and counts it without a card", (await rpc("count_rewash", { p_order: again.body, p_count: 1 }, wash.h)).status < 300 && (await rest(`orders?id=eq.${again.body}&select=amount_cents`)).body?.[0]?.amount_cents === 0);
    ctx.assert("care: no refund while the rewash is on its way", (await rpc("ask_refund", { p_order: order.id, p_note: "Still stained" }, customer.h)).status === 400);
    await home(again.body);
    const asked = await rpc("ask_refund", { p_order: order.id, p_note: "Still stained" }, customer.h);
    const claim = (await rest(`claims?order_id=eq.${order.id}&wants=eq.refund&select=id,asked_cents`)).body?.[0];
    ctx.assert("care: still not right, so a refund for all of it", asked.status < 300 && claim?.asked_cents === 1300, describeResponse(asked));

    const damage = await rpc("claim_damage", { p_order: order.id, p_item: "Wool coat", p_cents: 6000, p_note: "Torn", p_photo: `${customer.id}/${order.id}/report-1.jpg` }, customer.h);
    const coat = (await rest(`claims?order_id=eq.${order.id}&wants=eq.damage&select=id`)).body?.[0];
    ctx.assert("care: a damage claim with a photo", damage.status < 300 && Boolean(coat), describeResponse(damage));
    ctx.assert("care: only an admin answers it", (await rpc("decline_care", { p_claim: coat?.id, p_answer: "No" }, customer.h)).status === 403 && (await rpc("care_case", { p_claim: coat?.id }, admin.h)).body?.item === "Wool coat");
    await rpc("decline_care", { p_claim: coat?.id, p_answer: "The photo shows an old tear." }, admin.h);
    ctx.assert("care: and the customer reads why", (await rpc("care_options", { p_order: order.id }, customer.h)).body?.damage?.[0]?.answer === "The photo shows an old tear.");
  } finally {
    await setting({ enabled: false });
  }
}
