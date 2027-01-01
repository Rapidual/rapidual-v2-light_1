import { anonHeaders, describeResponse, request, saveAddress, svcHeaders, userHeaders } from "./lib.mjs";

/**
 * Someone brings a friend, against the real rules: a code, credit on the friend's first booking, credit back
 * once that laundry is paid for and home, and a heart on a store. Local only, with switches that are off for everyone.
 */
export async function runFriendFlow(ctx) {
  const { env } = ctx;
  const svc = svcHeaders(env);
  const back = { Prefer: "return=representation" };
  const rest = (path, init = {}, headers = svc) => request(`${env.url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } });
  const rpc = (name, body, headers) => rest(`rpc/${name}`, { method: "POST", body }, headers);
  const setting = (value) => rest("app_settings?key=eq.referrals", { method: "PATCH", body: { value } });
  const person = async (name) => {
    const email = `e2e+friend-${name}-${Date.now()}@rapidual-test.example`, password = `${crypto.randomUUID()}Aa1!`;
    const made = await request(`${env.url}/auth/v1/admin/users`, { method: "POST", headers: svc, body: { email, password, email_confirm: true, user_metadata: { full_name: `E2E ${name}` } } });
    const id = made.body?.id;
    if (!id) { ctx.assert(`friend: ${name} account`, false, describeResponse(made)); return null; }
    ctx.users.push({ id, email, password });
    const signed = await request(`${env.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: anonHeaders(env), body: { email, password } });
    return { id, h: userHeaders(env, signed.body?.access_token) };
  };
  const sender = await person("sender"), friend = await person("friend");
  if (!sender || !friend) return;
  const addressId = await saveAddress(ctx, friend.h, friend.id);
  if (!addressId) return;
  try {
    ctx.assert("friend: codes are off", (await rpc("my_referral", {}, sender.h)).body === null);
    await setting({ enabled: true, friend_cents: 500, credit_cents: 700, max_friends: 20 });
    const { code } = (await rpc("my_referral", {}, sender.h)).body ?? {};
    ctx.assert("friend: everyone gets a code", /^[A-Z2-9]{6}$/.test(code ?? ""));
    ctx.assert("friend: nobody can name their own referrer", (await rest(`referrals?user_id=eq.${sender.id}`, { method: "PATCH", body: { referred_by: friend.id } }, sender.h)).status >= 400);
    ctx.assert("friend: your own code is refused", (await rpc("use_referral", { p_code: code }, sender.h)).status === 400);
    const used = await rpc("use_referral", { p_code: code.toLowerCase() }, friend.h);
    ctx.assert("friend: the code gives credit right away", used.body === 500, describeResponse(used));
    const credit = (await rest("customer_credits?select=code,cents", {}, friend.h)).body?.[0];
    ctx.assert("friend: only they can see it", credit?.cents === 500 && (await rest("customer_credits?select=code", {}, sender.h)).body?.length === 0);

    const slot = (await rpc("available_pickup_days", { p_address: addressId, p_count: 1 }, friend.h)).body?.[0];
    const book = (promo) => rest("orders", { method: "POST", headers: back, body: { user_id: friend.id, address_id: addressId, bag_count: 2, scheduled_for: slot?.starts_at, route_id: slot?.route_id, preferences: {}, promo_code: promo } });
    ctx.assert("friend: a made-up credit is refused", (await book("CR2500-AAAAAA")).status === 400);
    const booked = await book(credit?.code);
    const order = booked.body?.[0];
    ctx.assert("friend: it goes on their first pickup", order?.promo_code === credit?.code, describeResponse(booked));
    ctx.assert("friend: and on one pickup only", (await book(credit?.code)).status === 400);

    ctx.assert("friend: nothing earned while it's still being washed", (await rpc("my_referral", {}, sender.h)).body?.earned_cents === 0);
    // Saving a card notes Stripe's fingerprint for it. This order was paid by hand, so it's noted by hand: two people, two cards.
    // A server without 0126 doesn't keep one, and says 404.
    for (const [who, print] of [[sender, "print_sender"], [friend, "print_friend"]]) await rpc("note_card_print", { p_user: who.id, p_print: print });
    const paid = await rest(`orders?id=eq.${order?.id}`, { method: "PATCH", headers: back, body: { payment_status: "paid", paid: true, amount_cents: 800 } });
    // The scans decide the stage, so the bags go home the way they really do.
    let home;
    for (const custody of ["picked_up", "at_washhq", "counted", "washing", "ready", "out_for_delivery", "delivered"]) home = await rest(`bags?order_id=eq.${order?.id}`, { method: "PATCH", headers: back, body: { custody } });
    const [now] = (await rest(`orders?id=eq.${order?.id}&select=stage,payment_status`)).body ?? [];
    ctx.assert("friend: the laundry is home and paid for", now?.stage === "delivered" && now.payment_status === "paid", `${describeResponse(paid)} ${describeResponse(home)} ${JSON.stringify(now)}`);
    const mine = (await rpc("my_referral", {}, sender.h)).body;
    ctx.assert("friend: home and paid for, so the sender has theirs", mine?.earned_cents === 700 && mine.joined === 1 && mine.credits.length === 1, JSON.stringify(mine));
    const told = (await rest("notifications?select=title,body", {}, sender.h)).body ?? [];
    ctx.assert("friend: they hear about it, and not who it was", told.some((n) => n.title === "You earned $7.00") && !JSON.stringify(told).includes("E2E friend"), JSON.stringify(told));
  } finally {
    await setting({ enabled: false, friend_cents: null, credit_cents: null, max_friends: 20 });
  }
}
