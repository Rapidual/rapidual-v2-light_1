import { request, stripeApi, svcHeaders } from "./lib.mjs";

/** Remove the auth users this run created (orders cascade) and their Stripe test objects. */
export async function cleanup(ctx) {
  const { env } = ctx;

  for (const id of ctx.cancelIds) {
    const res = await stripeApi(ctx, `/payment_intents/${id}/cancel`, { method: "POST" });
    const benign = res.body?.error?.code === "payment_intent_unexpected_state";
    ctx.assert(`cleanup cancel ${id}`, res.status < 300 || benign, `status ${res.status} ${res.body?.error?.code ?? ""}`);
  }

  for (const id of ctx.refundIds) {
    const res = await stripeApi(ctx, "/refunds", { method: "POST", form: { payment_intent: id } });
    const duplicate = res.body?.error?.code === "charge_already_refunded";
    ctx.assert(`cleanup refund ${id}`, res.status < 300 || duplicate, `status ${res.status} ${res.body?.error?.code ?? res.body?.error?.message ?? ""}`);
  }

  for (const user of ctx.users) {
    const profile = await request(
      `${env.url}/rest/v1/profiles?id=eq.${user.id}&select=stripe_customer_id`,
      { headers: svcHeaders(env) },
    );
    const customerId = Array.isArray(profile.body) ? profile.body[0]?.stripe_customer_id : null;
    if (customerId) ctx.customerIds.add(customerId);

    const listed = await stripeApi(ctx, `/customers?email=${encodeURIComponent(user.email)}&limit=10`);
    for (const customer of listed.body?.data ?? []) {
      if (customer?.id) ctx.customerIds.add(customer.id);
    }
  }

  for (const id of ctx.customerIds) {
    const res = await stripeApi(ctx, `/customers/${id}`, { method: "DELETE" });
    ctx.assert(`cleanup stripe customer ${id}`, res.status < 300 || res.status === 404, `status ${res.status}`);
  }

  for (const user of ctx.users) {
    const res = await request(`${env.url}/auth/v1/admin/users/${user.id}`, {
      method: "DELETE",
      headers: svcHeaders(env),
    });
    ctx.assert(`cleanup auth user ${user.id}`, res.status === 200, `status ${res.status}`);

    const orders = await request(
      `${env.url}/rest/v1/orders?user_id=eq.${user.id}&select=id`,
      { headers: svcHeaders(env) },
    );
    const left = Array.isArray(orders.body) ? orders.body.length : -1;
    ctx.assert(`cleanup orders for ${user.id}`, orders.status === 200 && left === 0, `status ${orders.status} remaining ${left}`);
  }

  if (ctx.users.length === 0) ctx.assert("cleanup", true, "no users were created");
}
