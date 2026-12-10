#!/usr/bin/env node
// Manual hosted Realtime probe. Not part of CI.
//
// Checks private broadcast joins for route:<id>, order-<id>, and bags-<id>.
// Clients listen for broadcast, not postgres_changes. Migration 0008 authorizes
// those joins when realtime.messages.extension = 'broadcast'.
// Order updates broadcast stage, updated_at, and bag_count. Hosted realtime.send
// may also add id (the message uuid). Bag changes broadcast order_id, plus that id.
// The app refetches bags.
//
// Required env (names only; this script never prints the values):
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY   publish the route broadcast and touch one bag
//   SUPABASE_TEST_USER_EMAIL    order owner
//   SUPABASE_TEST_USER_PASSWORD
//   SUPABASE_TEST_NONMEMBER_EMAIL
//   SUPABASE_TEST_NONMEMBER_PASSWORD
//   SUPABASE_TEST_ROUTE_ID      route id, not the route: topic
//   SUPABASE_TEST_ORDER_ID      uuid the owner can see
//
// The owner needs an active (not delivered) stop on that route so route:<id>
// allows them. The order needs one bag row. Public Realtime access must be OFF.
// The script prints `public access: on`, `off`, or `unknown`. It masks keys,
// refresh tokens, and the test users' emails.
//
//   node qa/realtime-probe.mjs
//
// Example values, not real keys:
//   SUPABASE_URL=https://YOUR_PROJECT.supabase.co
//   SUPABASE_ANON_KEY=YOUR_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY

import { createRequire } from "node:module";

const JOIN_AUTH_EXTENSION = "broadcast";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUTE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const ORDER_KEYS = ["bag_count", "stage", "updated_at"];
const BAG_KEYS = ["order_id"];

const envNames = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_TEST_USER_EMAIL",
  "SUPABASE_TEST_USER_PASSWORD",
  "SUPABASE_TEST_NONMEMBER_EMAIL",
  "SUPABASE_TEST_NONMEMBER_PASSWORD",
  "SUPABASE_TEST_ROUTE_ID",
  "SUPABASE_TEST_ORDER_ID",
];

const secrets = [];
const results = [];

function remember(value) {
  if (typeof value === "string" && value.length >= 6) secrets.push(value);
}

function rememberEmail(value) {
  if (typeof value !== "string" || !value.includes("@")) return;
  secrets.push(value);
  const lower = value.toLowerCase();
  if (lower !== value) secrets.push(lower);
}

function redact(value) {
  let text = String(value);
  const hidden = [...secrets].filter((secret) => secret.length > 0).sort((a, b) => b.length - a.length);
  for (const secret of hidden) text = text.split(secret).join("[redacted]");
  return text;
}

function record(ok, name, detail = "") {
  results.push(ok);
  const suffix = detail ? ` — ${redact(detail)}` : "";
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${suffix}`);
}

function requireEnv() {
  const missing = envNames.filter((name) => !process.env[name]);
  if (missing.length === 0) return true;
  for (const name of missing) record(false, `env ${name}`, "missing");
  return false;
}

function loadClient() {
  const require = createRequire(new URL("../apps/consumer/package.json", import.meta.url));
  return require("@supabase/supabase-js").createClient;
}

function clientOptions() {
  return {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  };
}

function topics(routeId, orderId) {
  return {
    route: `route:${routeId}`,
    order: `order-${orderId}`,
    bags: `bags-${orderId}`,
  };
}

function subscribe(client, topic, isPrivate, events = []) {
  const received = [];
  const channel = client.channel(topic, { config: { private: isPrivate } });
  for (const event of events) {
    channel.on("broadcast", { event }, (message) => {
      received.push({ event, payload: message?.payload ?? null });
    });
  }
  const status = new Promise((resolve) => {
    const timer = setTimeout(() => resolve("TIMED_OUT"), 12000);
    channel.subscribe((next) => {
      if (next === "SUBSCRIBED" || next === "CHANNEL_ERROR" || next === "TIMED_OUT" || next === "CLOSED") {
        clearTimeout(timer);
        resolve(next);
      }
    });
  });
  return { channel, status, received };
}

async function signIn(createClient, url, anonKey, email, password) {
  const client = createClient(url, anonKey, clientOptions());
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    throw new Error(error?.message || "sign-in failed");
  }
  remember(data.session.access_token);
  remember(data.session.refresh_token);
  rememberEmail(data.session.user?.email);
  await client.realtime.setAuth(data.session.access_token);
  return client;
}

async function expectClosed(createClient, url, anonKey, label, topic, isPrivate, user) {
  const mode = isPrivate ? "private:true" : "private:false";
  const why = isPrivate ? "no membership" : "public access OFF refuses private:false";
  let client;
  try {
    client = user
      ? await signIn(createClient, url, anonKey, user.email, user.password)
      : createClient(url, anonKey, clientOptions());
    const joined = subscribe(client, topic, isPrivate);
    const status = await joined.status;
    record(status === "CHANNEL_ERROR", `[${mode}] ${label} ${topic}`, `${status}; ${why}; extension ${JOIN_AUTH_EXTENSION}`);
    await client.removeChannel(joined.channel);
  } catch (error) {
    record(false, `[${mode}] ${label} ${topic}`, error instanceof Error ? error.message : "join failed");
  } finally {
    if (client) await client.auth.signOut().catch(() => {});
  }
}

function payloadKeysOk(payload, required) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const keys = Object.keys(payload);
  const allowed = new Set([...required, "id"]);
  if (!required.every((key) => keys.includes(key))) return false;
  if (!keys.every((key) => allowed.has(key))) return false;
  if (!("id" in payload)) return true;
  return typeof payload.id === "string" && UUID.test(payload.id);
}

async function readPublicAccess(createClient, url, serviceKey) {
  try {
    const admin = createClient(url, serviceKey, clientOptions());
    const { data, error } = await admin.schema("_realtime").from("tenants").select("private_only").limit(1);
    const flag = data?.[0]?.private_only;
    if (error || typeof flag !== "boolean") return "unknown";
    return flag ? "off" : "on";
  } catch {
    return "unknown";
  }
}

async function waitFor(received, ready, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (received.some(ready)) return received.find(ready);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

async function main() {
  if (!requireEnv()) return;
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const routeId = process.env.SUPABASE_TEST_ROUTE_ID;
  const orderId = process.env.SUPABASE_TEST_ORDER_ID;
  for (const value of [url, anonKey, serviceKey, process.env.SUPABASE_TEST_USER_PASSWORD, process.env.SUPABASE_TEST_NONMEMBER_PASSWORD]) {
    remember(value);
  }
  rememberEmail(process.env.SUPABASE_TEST_USER_EMAIL);
  rememberEmail(process.env.SUPABASE_TEST_NONMEMBER_EMAIL);
  let host = "invalid-url";
  try {
    host = new URL(url).host;
  } catch {
    record(false, "SUPABASE_URL", "not a url");
    return;
  }
  if (!ROUTE_ID.test(routeId)) {
    record(false, "SUPABASE_TEST_ROUTE_ID", "must match [A-Za-z0-9][A-Za-z0-9_-]*");
    return;
  }
  if (!UUID.test(orderId)) {
    record(false, "SUPABASE_TEST_ORDER_ID", "must be one uuid");
    return;
  }
  console.log(`probing ${host}; join authorization checks realtime.messages.extension=${JOIN_AUTH_EXTENSION}`);

  let createClient;
  try {
    createClient = loadClient();
  } catch (error) {
    record(false, "load @supabase/supabase-js", error instanceof Error ? error.message : "import failed");
    return;
  }

  console.log(`public access: ${await readPublicAccess(createClient, url, serviceKey)}`);

  const names = topics(routeId, orderId);
  const owner = {
    email: process.env.SUPABASE_TEST_USER_EMAIL,
    password: process.env.SUPABASE_TEST_USER_PASSWORD,
  };
  const nonMember = {
    email: process.env.SUPABASE_TEST_NONMEMBER_EMAIL,
    password: process.env.SUPABASE_TEST_NONMEMBER_PASSWORD,
  };

  for (const topic of [names.route, names.order, names.bags]) {
    await expectClosed(createClient, url, anonKey, "anon-no-user-jwt", topic, true, null);
    await expectClosed(createClient, url, anonKey, "non-member", topic, true, nonMember);
    await expectClosed(createClient, url, anonKey, "anon-no-user-jwt", topic, false, null);
    await expectClosed(createClient, url, anonKey, "non-member", topic, false, nonMember);
  }
  for (const topic of [names.order, names.bags]) {
    await expectClosed(createClient, url, anonKey, "owner", topic, false, owner);
  }

  const admin = createClient(url, serviceKey, clientOptions());
  let ownerClient;
  const open = [];
  try {
    ownerClient = await signIn(createClient, url, anonKey, owner.email, owner.password);
    const nonce = `probe-${Date.now()}`;
    const routeJoin = subscribe(ownerClient, names.route, true, ["driver_location"]);
    const orderJoin = subscribe(ownerClient, names.order, true, ["UPDATE"]);
    const bagsJoin = subscribe(ownerClient, names.bags, true, ["change"]);
    open.push(routeJoin.channel, orderJoin.channel, bagsJoin.channel);
    const [routeStatus, orderStatus, bagsStatus] = await Promise.all([
      routeJoin.status,
      orderJoin.status,
      bagsJoin.status,
    ]);
    record(routeStatus === "SUBSCRIBED", `[private:true] owner ${names.route}`, routeStatus);
    record(orderStatus === "SUBSCRIBED", `[private:true] owner ${names.order}`, orderStatus);
    record(bagsStatus === "SUBSCRIBED", `[private:true] owner ${names.bags}`, bagsStatus);
    if (routeStatus !== "SUBSCRIBED" || orderStatus !== "SUBSCRIBED" || bagsStatus !== "SUBSCRIBED") return;

    const published = await fetch(`${url.replace(/\/$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        messages: [{
          topic: names.route,
          event: "driver_location",
          private: true,
          payload: { lat: 33.75, lng: -117.87, etaMinutes: 4, nonce },
        }],
      }),
    });
    if (!published.ok) {
      record(false, `[private:true] owner ${names.route} broadcast`, `publish HTTP ${published.status}`);
    } else {
      const message = await waitFor(routeJoin.received, (item) => item.payload?.nonce === nonce, 12000);
      record(
        Boolean(message),
        `[private:true] owner ${names.route} received broadcast driver_location`,
        message ? `extension ${JOIN_AUTH_EXTENSION}` : "no driver_location broadcast",
      );
    }

    const updated = await ownerClient.from("orders").update({ updated_at: new Date().toISOString() }).eq("id", orderId);
    if (updated.error) {
      record(false, `[private:true] owner ${names.order} broadcast`, updated.error.message);
    } else {
      const message = await waitFor(orderJoin.received, (item) => item.event === "UPDATE", 12000);
      const keysOk = message ? payloadKeysOk(message.payload, ORDER_KEYS) : false;
      record(
        keysOk,
        `[private:true] owner ${names.order} received broadcast UPDATE`,
        message
          ? `extension ${JOIN_AUTH_EXTENSION}; payload keys ${Object.keys(message.payload ?? {}).sort().join(",")}`
          : "no UPDATE broadcast",
      );
    }

    const bags = await admin.from("bags").select("id").eq("order_id", orderId).limit(1);
    const bag = bags.data?.[0];
    if (bags.error || !bag) {
      record(false, `[private:true] owner ${names.bags} broadcast`, bags.error?.message || "order has no bag row");
    } else {
      const touched = await admin.from("bags").update({ custody_at: new Date().toISOString() }).eq("id", bag.id);
      if (touched.error) {
        record(false, `[private:true] owner ${names.bags} broadcast`, touched.error.message);
      } else {
        const message = await waitFor(bagsJoin.received, (item) => item.event === "change", 12000);
        const keysOk = message ? payloadKeysOk(message.payload, BAG_KEYS) : false;
        record(
          keysOk,
          `[private:true] owner ${names.bags} received broadcast change`,
          message
            ? `extension ${JOIN_AUTH_EXTENSION}; payload keys ${Object.keys(message.payload ?? {}).sort().join(",")}; client refetches`
            : "no change broadcast",
        );
      }
    }
  } catch (error) {
    record(false, "[private:true] owner receive", error instanceof Error ? error.message : "receive failed");
  } finally {
    if (ownerClient) {
      for (const channel of open) await ownerClient.removeChannel(channel).catch(() => {});
      await ownerClient.auth.signOut().catch(() => {});
    }
  }
}

main()
  .catch((error) => {
    record(false, "probe", error instanceof Error ? error.message : "probe failed");
  })
  .finally(() => {
    const failed = results.filter((ok) => !ok).length;
    const passed = results.length - failed;
    console.log(`${passed} passed, ${failed} failed`);
    process.exit(failed === 0 && results.length > 0 ? 0 : 1);
  });
