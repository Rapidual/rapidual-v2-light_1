import { anonHeaders, describeResponse, fnUrl, openSlot, request, saveAddress, svcHeaders, userHeaders, WHERE } from "./lib.mjs";

/** Deleting an account: refused while there's a pickup, then really gone. */
export async function runDeletionFlow(ctx) {
  const { env } = ctx;
  const make = async (name, app) => {
    const email = `e2e-delete-${name}+${Date.now()}@rapidual-test.example`, password = `${crypto.randomUUID()}Aa1!`;
    const made = await request(`${env.url}/auth/v1/admin/users`, { method: "POST", headers: svcHeaders(env), body: { email, password, email_confirm: true, ...(app ? { app_metadata: app } : {}) } });
    const id = made.body?.id;
    const signed = await request(`${env.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: anonHeaders(env), body: { email, password } });
    ctx.assert(`${name}: sign in`, Boolean(id) && Boolean(signed.body?.access_token), `create ${made.status} sign in ${signed.status}`);
    if (!id || !signed.body?.access_token) return null;
    ctx.users.push({ id, email, password });
    return { id, email, headers: userHeaders(env, signed.body.access_token) };
  };
  const remove = (who, confirm = "DELETE") => request(fnUrl(env, "delete-account"), { method: "POST", headers: who.headers, body: { confirm } });
  const gone = async (who) => {
    const user = await request(`${env.url}/auth/v1/admin/users/${who.id}`, { headers: svcHeaders(env) });
    const left = await request(`${env.url}/rest/v1/addresses?user_id=eq.${who.id}&select=id`, { headers: svcHeaders(env) });
    const ok = user.status === 404 && left.body?.length === 0;
    if (ok) ctx.users = ctx.users.filter((u) => u.id !== who.id);
    return { ok, detail: `user ${user.status}, addresses left ${left.body?.length}` };
  };

  const who = await make("customer");
  if (!who) return;
  const addressId = await saveAddress(ctx, who.headers, who.id);
  const slot = addressId ? await openSlot(ctx, who.headers, addressId) : null;
  if (!slot) return;
  const typo = await remove(who, "delete");
  ctx.assert("delete needs the exact word", typo.status === 400, describeResponse(typo));
  const booked = await request(`${env.url}/rest/v1/orders`, {
    method: "POST", headers: { ...who.headers, Prefer: "return=representation" },
    body: { id: crypto.randomUUID(), user_id: who.id, bag_count: 1, per_bag_price: 7, scheduled_for: slot.starts_at, route_id: slot.route_id, address_id: addressId, preferences: {}, estimated_bag_count: 1 },
  });
  const early = await remove(who);
  ctx.assert("delete waits for a booked pickup", booked.status === 201 && early.status === 409 && early.body?.code === "order_active", describeResponse(early));
  const canceled = await request(`${env.url}/rest/v1/orders?id=eq.${booked.body?.[0]?.id}&stage=eq.scheduled`, { method: "DELETE", headers: { ...who.headers, Prefer: "return=representation" } });
  ctx.assert("cancel the pickup", canceled.status === 200 && canceled.body?.length === 1, describeResponse(canceled));
  const done = await remove(who);
  const after = await gone(who);
  ctx.assert("delete removes the account", done.status === 200 && done.body?.ok === true && !done.body?.appleByHand && after.ok, `${describeResponse(done)} ${after.detail}`);

  // Hosted would talk to Apple once the key is there, about an Apple account that isn't real.
  if (WHERE !== "Local") return;
  const apple = await make("apple", { provider: "apple", providers: ["apple"] });
  if (!apple) return;
  const removed = await remove(apple);
  const left = await gone(apple);
  ctx.assert("an Apple account deletes without our Apple key, and says what's left to do", removed.status === 200 && removed.body?.appleByHand === true && left.ok, `${describeResponse(removed)} ${left.detail}`);
}
