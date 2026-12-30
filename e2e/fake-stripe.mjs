/**
 * A stand-in for Stripe, for the local run only. Nothing here can reach Stripe.
 *
 * It keeps the rules our code leans on: an idempotency key does its work once and
 * refuses a different body, money moves only on a confirm, a finished payment can't be
 * canceled, a payment can't be refunded twice, and every success is also sent to our
 * webhook, signed the way Stripe signs it.
 */
import crypto from "node:crypto";
import http from "node:http";

export function startFakeStripe({ port, webhookUrl, webhookSecret }) {
  const made = { customers: new Map(), setups: new Map(), intents: new Map(), refunds: new Map(), methods: new Map(), typed: new Set(), events: [] };
  const replies = new Map();
  const unknown = [];
  let n = 0;
  const id = (prefix) => `${prefix}_local${crypto.randomBytes(6).toString("hex")}${++n}`;
  const card = (method, customer) => ({ id: method, object: "payment_method", type: "card", customer: customer ?? null, card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2034, wallet: null, fingerprint: `print_${customer ?? "none"}` } });
  const now = () => Math.floor(Date.now() / 1000);

  const deliver = async (type, object) => {
    const event = { id: id("evt"), object: "event", api_version: "2024-06-20", created: now(), livemode: false, type, pending_webhooks: 0, data: { object: structuredClone(object) } };
    made.events.unshift(event);
    const raw = JSON.stringify(event), t = now();
    const v1 = crypto.createHmac("sha256", webhookSecret).update(`${t}.${raw}`).digest("hex");
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(webhookUrl, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` }, body: raw }).catch(() => null);
      if (process.env.E2E_DEBUG) console.error(type, res?.status, await res?.text());
      if (res && res.status < 300) return;
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
    console.error(`fake stripe: our webhook never accepted ${type}`);
  };

  const refuse = (message, code) => [400, { error: { type: "invalid_request_error", message, ...(code ? { code } : {}) } }];
  const missing = (what) => [404, { error: { type: "invalid_request_error", code: "resource_missing", message: `No such ${what}` } }];
  const metadata = (form) => Object.fromEntries([...form].flatMap(([k, v]) => { const m = /^metadata\[(.+)\]$/.exec(k); return m ? [[m[1], v]] : []; }));
  const later = [];
  const pay = (intent) => {
    // A hold only sets the money aside. A capture takes it.
    if (intent.capture_method === "manual") { intent.status = "requires_capture"; intent.amount_capturable = intent.amount; intent.latest_charge = id("ch"); later.push(() => deliver("payment_intent.amount_capturable_updated", intent)); return; }
    intent.status = "succeeded"; intent.amount_received = intent.amount; intent.latest_charge = id("ch"); later.push(() => deliver("payment_intent.succeeded", intent));
  };

  // What Stripe adds when asked for the charge itself: its fee, what went back, and when a hold ends.
  const whole = (i, form, query) => {
    if (![...form, ...query].some(([k, v]) => k.startsWith("expand[") && v.startsWith("latest_charge")) || !i.latest_charge) return i;
    const back = [...made.refunds.values()].filter((r) => r.payment_intent === i.id).reduce((s, r) => s + r.amount, 0), paid = i.status === "succeeded";
    return { ...i, latest_charge: { id: i.latest_charge, object: "charge", amount_refunded: back, balance_transaction: paid ? { object: "balance_transaction", fee: Math.round(i.amount_received * 0.029) + 30 } : null, payment_method_details: { card: paid ? {} : { capture_before: Math.floor(Date.now() / 1000) + 6 * 86_400 } } } };
  };
  function answer(method, path, form, query) {
    const parts = path.split("/").slice(2);
    const [kind, key, verb] = parts;
    if (kind === "ephemeral_keys") return [200, { id: id("ephkey"), object: "ephemeral_key", secret: id("ek_test") }];
    if (kind === "customers") {
      if (key === "search") return [200, { object: "search_result", data: [], has_more: false }];
      if (!key && method === "GET") return [200, { object: "list", data: [...made.customers.values()].filter((c) => !query.get("email") || c.email === query.get("email")) }];
      if (!key) { const c = { id: id("cus"), object: "customer", livemode: false, email: form.get("email"), metadata: metadata(form), invoice_settings: { default_payment_method: null } }; made.customers.set(c.id, c); return [200, c]; }
      const c = made.customers.get(key);
      if (!c) return missing("customer");
      if (method === "DELETE") { made.customers.delete(key); return [200, { id: key, object: "customer", deleted: true }]; }
      if (verb === "payment_methods") return [200, { object: "list", data: [...made.methods.values()].filter((m) => m.customer === key) }];
      const chosen = form.get("invoice_settings[default_payment_method]");
      if (chosen) c.invoice_settings.default_payment_method = chosen;
      return [200, c];
    }
    if (kind === "payment_methods") {
      if (!key) return [200, { object: "list", data: [...made.methods.values()].filter((m) => m.customer === query.get("customer")) }];
      const m = made.methods.get(key);
      if (!m) return missing("payment_method");
      if (verb === "detach") { m.customer = null; made.methods.delete(key); }
      return [200, m];
    }
    if (kind === "setup_intents") {
      if (!key) { const s = { id: id("seti"), object: "setup_intent", status: "requires_payment_method", customer: form.get("customer"), payment_method: null, livemode: false, metadata: metadata(form), usage: form.get("usage") }; s.client_secret = `${s.id}_secret_local`; made.setups.set(s.id, s); return [200, s]; }
      const s = made.setups.get(key);
      if (!s) return missing("setup_intent");
      if (verb === "confirm") {
        const method_ = card(id("pm"), s.customer);
        made.methods.set(method_.id, method_);
        s.payment_method = method_.id; s.status = "succeeded";
        later.push(() => deliver("setup_intent.succeeded", s));
      }
      return [200, s];
    }
    if (kind === "payment_intents") {
      if (!key && method === "GET") return [200, { object: "list", data: [...made.intents.values()].filter((i) => i.customer === query.get("customer")), has_more: false }];
      if (!key) {
        const i = { id: id("pi"), object: "payment_intent", amount: Number(form.get("amount")), amount_received: 0, currency: form.get("currency"), customer: form.get("customer"), payment_method: form.get("payment_method"), capture_method: form.get("capture_method") ?? "automatic", livemode: false, metadata: metadata(form), last_payment_error: null, latest_charge: null };
        i.client_secret = `${i.id}_secret_local`;
        i.status = i.payment_method ? "requires_confirmation" : "requires_payment_method";
        made.intents.set(i.id, i);
        // A card typed into Stripe's own form comes as a token, and its name says how the bank will answer.
        const typed = form.get("confirmation_token");
        if (typed && form.get("confirm") === "true") {
          if (/used/.test(typed) || made.typed.has(typed)) return refuse("This ConfirmationToken has already been used.");
          made.typed.add(typed); i.payment_method = id("pm");
          if (/declined/.test(typed)) { i.status = "requires_payment_method"; i.last_payment_error = { code: "card_declined", decline_code: /funds/.test(typed) ? "insufficient_funds" : "generic_decline" }; return [402, { error: { type: "card_error", message: "Your card was declined.", ...i.last_payment_error, payment_intent: i } }]; }
          if (/bank/.test(typed)) { i.status = "requires_action"; i.next_action = { type: "use_stripe_sdk" }; return [200, i]; }
        }
        if (form.get("confirm") === "true") pay(i);
        return [200, i];
      }
      const i = made.intents.get(key);
      if (!i) return missing("payment_intent");
      if (verb === "cancel") { if (i.status === "succeeded" || i.status === "canceled") return refuse("This PaymentIntent can't be canceled.", "payment_intent_unexpected_state"); i.status = "canceled"; }
      if (verb === "capture") {
        const taking = Number(form.get("amount_to_capture") ?? i.amount);
        if (i.status !== "requires_capture") return refuse("This PaymentIntent could not be captured.", "payment_intent_unexpected_state");
        if (taking > i.amount) return refuse("You can't capture more than was held.", "amount_too_large");
        i.status = "succeeded"; i.amount_received = taking; i.amount_capturable = 0; later.push(() => deliver("payment_intent.succeeded", i));
      }
      // The bank asked, and they said it wasn't them.
      if (verb === "bank_no") { i.status = "requires_payment_method"; i.last_payment_error = { code: "payment_intent_authentication_failure" }; }
      if (verb === "confirm") { if (i.status === "succeeded" || i.status === "requires_capture") return refuse("Already succeeded.", "payment_intent_unexpected_state"); if (form.get("payment_method")) i.payment_method = form.get("payment_method"); pay(i); }
      return [200, whole(i, form, query)];
    }
    if (kind === "refunds") {
      if (method === "GET") return [200, { object: "list", data: [...made.refunds.values()].filter((r) => r.payment_intent === query.get("payment_intent")) }];
      const i = made.intents.get(form.get("payment_intent"));
      if (!i) return missing("payment_intent");
      const back = [...made.refunds.values()].filter((r) => r.payment_intent === i.id).reduce((s, r) => s + r.amount, 0);
      const amount = form.get("amount") ? Number(form.get("amount")) : i.amount_received - back;
      if (amount <= 0) return refuse("Charge has already been refunded.", "charge_already_refunded");
      if (back + amount > i.amount_received) return refuse("Refund amount is greater than unrefunded amount on charge");
      const r = { id: id("re"), object: "refund", amount, payment_intent: i.id, status: "succeeded", livemode: false, metadata: metadata(form) };
      made.refunds.set(r.id, r);
      return [200, r];
    }
    if (kind === "balance") return [200, { object: "balance", livemode: false, available: [] }];
    if (kind === "webhook_endpoints" && method === "GET") return [200, { object: "list", data: [] }];
    if (kind === "events") return [200, { object: "list", data: made.events.filter((e) => !query.get("types[]") || e.type === query.get("types[]")).slice(0, 10) }];
    unknown.push(`${method} ${path}`);
    return [404, { error: { message: `The fake doesn't know ${method} ${path}` } }];
  }

  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, "http://stripe.local");
    const key = req.headers["idempotency-key"];
    let reply;
    if (key && replies.has(key)) {
      const first = replies.get(key);
      reply = first.raw === raw && first.path === url.pathname ? first.reply : [400, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters." } }];
    } else {
      reply = answer(req.method, url.pathname, new URLSearchParams(raw), url.searchParams);
      // A snapshot, the way Stripe replays the first answer.
      reply = [reply[0], structuredClone(reply[1])];
      if (key && req.method === "POST") replies.set(key, { raw, path: url.pathname, reply });
    }
    if (process.env.E2E_DEBUG) console.error(req.method, url.pathname, key, raw.slice(0, 300), reply[0]);
    res.writeHead(reply[0], { "content-type": "application/json", "request-id": id("req") });
    res.end(JSON.stringify(reply[1]));
    for (const job of later.splice(0)) void job();
  });
  return new Promise((ready) => server.listen(port, "127.0.0.1", () => ready({ server, made, unknown })));
}
