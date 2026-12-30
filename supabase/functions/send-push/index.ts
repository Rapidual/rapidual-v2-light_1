import { adminClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { isMuted, isOrderUpdate, pushExtras, renderPush } from "../../../packages/shared/src/pushCopy.ts";
import {
  countDeliveredTickets,
  credentialsMissing,
  deliveryPlan,
  expoPushMessages,
  offerSecondsLeft,
  pushBodySignature,
  pushDataUrl,
  readExpoTickets,
  secretsMatch,
  settleQuietHours,
  tokensToPrune,
} from "../_shared/pushPlan.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

// Sentry is out of build 6. It comes in build 7 with PR #5.
// Do not import ../_shared/sentry.ts or call captureFunctionError here.

// Sends a push to a user's devices via Expo and mirrors it into the in-app inbox.
// Call it from the status trigger (pg_net), another function, or ops tooling.
// Requires PUSH_FN_SECRET so the anon key alone can't spam users.
//
// Tokens are checked before any inbox insert. A dedupeKey is claimed in
// push_dispatches so a retry does not add a second inbox row or a second push
// after Expo accepted the first one. DeviceNotRegistered tokens are deleted.

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const STALE_ATTEMPT_MS = 2 * 60 * 1000;

interface PushRequest {
  userId: string;
  title: string | null;
  body: string | null;
  icon: string;
  dedupeKey: string | null;
  url: string | null;
  event: string | null;
  facts: Record<string, unknown>;
}

interface DispatchRow {
  dedupe_key: string;
  url: string | null;
  event: string | null;
  facts: Record<string, unknown>;
  title: string | null;
  body: string | null;
  inbox_at: string | null;
  push_attempted_at: string | null;
  delivered_at: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function factsOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function readRequest(payload: unknown): PushRequest | null {
  if (!isRecord(payload)) return null;
  const { userId, title, body, icon, dedupeKey, url, event, facts } = payload;
  if (typeof userId !== "string" || userId.length === 0) return null;
  if (icon != null && typeof icon !== "string") return null;
  if (dedupeKey != null && typeof dedupeKey !== "string") return null;
  if (url != null && typeof url !== "string") return null;
  if (event != null && typeof event !== "string") return null;
  const eventName = textOrNull(event);
  const titleText = textOrNull(title);
  const bodyText = textOrNull(body);
  if (!eventName && (!titleText || !bodyText)) return null;
  return {
    userId,
    title: titleText,
    body: bodyText,
    icon: typeof icon === "string" && icon.length > 0 ? icon : "notifications",
    dedupeKey: textOrNull(dedupeKey),
    url: pushDataUrl(typeof url === "string" ? url : null),
    event: eventName,
    facts: factsOf(facts),
  };
}

function copyFacts(facts: Record<string, unknown>) {
  const numberOrNull = (value: unknown) => (typeof value === "number" ? value : null);
  const stringOrNull = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    bagCount: numberOrNull(facts.bagCount),
    driverName: stringOrNull(facts.driverName),
    arrivalWindow: stringOrNull(facts.arrivalWindow),
    kind: stringOrNull(facts.kind),
    customerName: stringOrNull(facts.customerName),
    serviceDate: stringOrNull(facts.serviceDate),
    payCents: numberOrNull(facts.payCents),
    tripMinutes: numberOrNull(facts.tripMinutes),
    vehicle: stringOrNull(facts.vehicle),
  };
}

function tokenOf(row: unknown): string | null {
  if (!isRecord(row)) return null;
  return typeof row.token === "string" && row.token.length > 0 ? row.token : null;
}

function asDispatch(row: unknown): DispatchRow | null {
  if (!isRecord(row) || typeof row.dedupe_key !== "string") return null;
  return {
    dedupe_key: row.dedupe_key,
    url: pushDataUrl(typeof row.url === "string" ? row.url : null),
    event: textOrNull(row.event),
    facts: factsOf(row.facts),
    title: textOrNull(row.title),
    body: textOrNull(row.body),
    inbox_at: typeof row.inbox_at === "string" ? row.inbox_at : null,
    push_attempted_at: typeof row.push_attempted_at === "string" ? row.push_attempted_at : null,
    delivered_at: typeof row.delivered_at === "string" ? row.delivered_at : null,
  };
}

function attemptIsFresh(row: DispatchRow): boolean {
  if (!row.push_attempted_at) return false;
  const at = Date.parse(row.push_attempted_at);
  if (Number.isNaN(at)) return true;
  return Date.now() - at < STALE_ATTEMPT_MS;
}

async function loadTokens(userId: string): Promise<{ tokens: string[] } | { error: string }> {
  const { data, error } = await adminClient.from("push_tokens").select("token").eq("user_id", userId);
  if (error) return { error: error.message };
  const tokens: string[] = [];
  for (const row of data ?? []) {
    const token = tokenOf(row);
    if (token) tokens.push(token);
  }
  return { tokens };
}

/** Whether this person turned this update off. If that can't be read, they get it. */
async function mutedFor(userId: string, event: string): Promise<boolean> {
  const { data, error } = await adminClient.from("notification_choices").select("muted").eq("user_id", userId).maybeSingle();
  if (error) console.error("notification_choices", error.message);
  return !error && isMuted(event, isRecord(data) ? data.muted : null);
}

async function ensureDispatch(req: PushRequest): Promise<DispatchRow | { error: string }> {
  if (!req.dedupeKey) return { error: "dedupeKey required" };
  const inserted = await adminClient
    .from("push_dispatches")
    .insert({
      dedupe_key: req.dedupeKey,
      user_id: req.userId,
      event: req.event,
      facts: req.facts,
      title: req.title,
      body: req.body,
      icon: req.icon,
      url: req.url,
    })
    .select("dedupe_key, url, event, facts, title, body, inbox_at, push_attempted_at, delivered_at")
    .maybeSingle();

  if (!inserted.error && inserted.data) {
    const row = asDispatch(inserted.data);
    if (row) return row;
  }
  if (inserted.error && inserted.error.code !== "23505") return { error: inserted.error.message };

  const existing = await adminClient
    .from("push_dispatches")
    .select("dedupe_key, url, event, facts, title, body, inbox_at, push_attempted_at, delivered_at")
    .eq("dedupe_key", req.dedupeKey)
    .maybeSingle();
  if (existing.error) return { error: existing.error.message };
  const row = asDispatch(existing.data);
  return row ?? { error: "Missing dispatch" };
}

async function claimAttempt(dedupeKey: string, staleBefore: string): Promise<"claimed" | "deduped" | { error: string }> {
  const now = new Date().toISOString();
  const first = await adminClient
    .from("push_dispatches")
    .update({ push_attempted_at: now })
    .eq("dedupe_key", dedupeKey)
    .is("delivered_at", null)
    .is("push_attempted_at", null)
    .select("dedupe_key");
  if (first.error) return { error: first.error.message };
  if ((first.data ?? []).length > 0) return "claimed";

  const stale = await adminClient
    .from("push_dispatches")
    .update({ push_attempted_at: now })
    .eq("dedupe_key", dedupeKey)
    .is("delivered_at", null)
    .lt("push_attempted_at", staleBefore)
    .select("dedupe_key");
  if (stale.error) return { error: stale.error.message };
  if ((stale.data ?? []).length > 0) return "claimed";
  return "deduped";
}

async function releaseAttempt(dedupeKey: string): Promise<void> {
  await adminClient
    .from("push_dispatches")
    .update({ push_attempted_at: null })
    .eq("dedupe_key", dedupeKey)
    .is("delivered_at", null);
}

async function insertInbox(req: PushRequest): Promise<{ ok: true } | { error: string }> {
  if (!req.title || !req.body) return { error: "Missing push copy" };
  const { error } = await adminClient.from("notifications").insert({
    user_id: req.userId,
    title: req.title,
    body: req.body,
    icon: req.icon,
    dedupe_key: req.dedupeKey,
  });
  if (error) return { error: error.message };
  if (req.dedupeKey) {
    await adminClient
      .from("push_dispatches")
      .update({ inbox_at: new Date().toISOString() })
      .eq("dedupe_key", req.dedupeKey)
      .is("inbox_at", null);
  }
  return { ok: true };
}

async function sendAndPrune(
  tokens: string[],
  req: PushRequest,
  urgentSeconds: number | null = null,
): Promise<
  | { ok: true; delivered: number; pruned: number; expo: unknown; credentials: boolean }
  | { error: string; expo?: unknown }
> {
  let res: Response;
  try {
    res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(expoPushMessages(tokens, req.title ?? "Rapidual", req.body ?? "", req.url, urgentSeconds, pushExtras(req.event ?? "", req.url))),
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Expo push failed" };
  }

  const expo: unknown = await res.json().catch(() => null);
  if (!res.ok) return { error: "Expo push failed", expo };

  const tickets = readExpoTickets(expo);
  // No APNs/FCM key yet. Leave the dedupe open and do not drop the device token.
  if (credentialsMissing(tickets)) {
    return { ok: true, delivered: 0, pruned: 0, expo, credentials: true };
  }
  const pruned = tokensToPrune(tokens, tickets);
  if (pruned.length > 0) {
    await adminClient.from("push_tokens").delete().in("token", pruned);
  }
  return { ok: true, delivered: countDeliveredTickets(tickets), pruned: pruned.length, expo, credentials: false };
}

async function vaultPushSecret(): Promise<string | null> {
  const { data, error } = await adminClient.rpc("push_dispatch_secret");
  if (error || typeof data !== "string" || data.length === 0) return null;
  return data;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "send-push");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const raw = await req.text();
    const secret = await vaultPushSecret();
    const signature = await pushBodySignature(secret ?? "", raw);
    if (!secretsMatch(req.headers.get("x-push-signature"), secret ? signature : null)) {
      return json({ ok: false, message: "Forbidden" }, 403);
    }

    const parsed = readRequest(JSON.parse(raw || "null"));
    if (!parsed) return json({ ok: false, message: "userId and an event or title and body are required" }, 400);

    let dispatch: DispatchRow | null = null;
    if (parsed.dedupeKey) {
      const row = await ensureDispatch(parsed);
      if ("error" in row) return json({ ok: false, message: row.error }, 500);
      dispatch = row;
    }

    const event = parsed.event ?? dispatch?.event ?? "";
    // A retry comes from the outbox with only the key. The words and the buttons still go by the event.
    parsed.event = event || null;
    const facts = Object.keys(parsed.facts).length > 0 ? parsed.facts : (dispatch?.facts ?? {});
    const rendered = event ? renderPush(event, copyFacts(facts)) : null;
    const title = rendered?.title ?? parsed.title ?? dispatch?.title ?? null;
    const body = rendered?.body ?? parsed.body ?? dispatch?.body ?? null;
    if (!title || !body) return json({ ok: false, message: "userId and an event or title and body are required" }, 400);
    parsed.title = title;
    parsed.body = body;
    if (rendered) parsed.icon = rendered.icon;
    if (!parsed.url && dispatch?.url) parsed.url = dispatch.url;

    // A driver offer goes out once, now, at any hour. It isn't queued, retried, or
    // kept in the inbox, because it's worth nothing after 20 seconds.
    const secondsLeft = offerSecondsLeft(event, facts.expiresAt, new Date());
    if (secondsLeft !== null) {
      if (secondsLeft === 0) return json({ ok: true, delivered: 0, inbox: false, note: "The offer is over" });
      const phones = await loadTokens(parsed.userId);
      if ("error" in phones) return json({ ok: false, message: phones.error }, 500);
      if (phones.tokens.length === 0) return json({ ok: true, delivered: 0, inbox: false, note: "No registered devices" });
      const offered = await sendAndPrune(phones.tokens, parsed, secondsLeft);
      if ("error" in offered) return json({ ok: false, message: offered.error }, 502);
      return json({ ok: true, delivered: offered.delivered, pruned: offered.pruned, inbox: false });
    }

    if (dispatch && (dispatch.delivered_at != null || attemptIsFresh(dispatch))) {
      return json({ ok: true, deduped: true, delivered: 0 });
    }

    // Turned off on the phone. It still goes in the in-app list, once, and isn't tried again.
    if (event && dispatch && (await mutedFor(parsed.userId, event))) {
      if (dispatch.inbox_at == null) {
        const written = await insertInbox(parsed);
        if ("error" in written) return json({ ok: false, message: written.error }, 500);
      }
      await adminClient.from("push_dispatches").update({ delivered_at: new Date().toISOString(), not_before: null })
        .eq("dedupe_key", dispatch.dedupe_key);
      return json({ ok: true, delivered: 0, inbox: true, note: "Turned off by the person" });
    }

    const settled = await settleQuietHours({
      event,
      now: new Date(),
      inboxRecorded: dispatch?.inbox_at != null,
      writeInbox: async () => {
        const written = await insertInbox(parsed);
        if ("error" in written) throw new Error(written.error);
      },
      holdPush: async (notBefore) => {
        if (!parsed.dedupeKey) return;
        const { error } = await adminClient.from("push_dispatches").update({
          title,
          body,
          icon: parsed.icon,
          url: parsed.url,
          event: event || null,
          facts,
          not_before: notBefore,
        }).eq("dedupe_key", parsed.dedupeKey);
        if (error) throw new Error(error.message);
      },
    });
    if (settled.deferred) {
      return json({ ok: true, queued: true, delivered: 0, inbox: settled.inbox, notBefore: settled.notBefore });
    }

    if (parsed.dedupeKey) {
      await adminClient.from("push_dispatches").update({
        title,
        body,
        icon: parsed.icon,
        url: parsed.url,
        event: event || null,
        facts,
      }).eq("dedupe_key", parsed.dedupeKey);
    }

    const loaded = await loadTokens(parsed.userId);
    if ("error" in loaded) return json({ ok: false, message: loaded.error }, 500);

    if (!parsed.dedupeKey) {
      const plan = deliveryPlan({ alreadyAttempted: false, tokenCount: loaded.tokens.length, inboxRecorded: false });
      if (plan.action === "no_devices") {
        return json({ ok: true, delivered: 0, inbox: false, note: "No registered devices" });
      }
      const inbox = await insertInbox(parsed);
      if ("error" in inbox) return json({ ok: false, message: inbox.error }, 500);
      const sent = await sendAndPrune(loaded.tokens, parsed);
      if ("error" in sent) return json({ ok: false, message: sent.error, expo: sent.expo ?? null }, 502);
      if (sent.credentials) {
        return json({ ok: true, delivered: 0, pruned: 0, inbox: true, deduped: false, note: "Push credentials are not configured", expo: sent.expo });
      }
      return json({ ok: true, delivered: sent.delivered, pruned: sent.pruned, inbox: true, deduped: false, expo: sent.expo });
    }

    if (!dispatch || !parsed.dedupeKey) return json({ ok: false, message: "Missing dispatch" }, 500);

    const plan = deliveryPlan({
      alreadyAttempted: false,
      tokenCount: loaded.tokens.length,
      inboxRecorded: dispatch.inbox_at != null,
    });
    if (plan.action === "deduped") return json({ ok: true, deduped: true, delivered: 0 });
    if (plan.action === "no_devices") {
      // Someone who said no to notifications still finds each step of their order in the app.
      const listed = isOrderUpdate(parsed.event) && dispatch.inbox_at == null ? await insertInbox(parsed) : null;
      await adminClient.from("push_dispatches").update({ not_before: null }).eq("dedupe_key", parsed.dedupeKey);
      return json({ ok: true, delivered: 0, inbox: listed !== null && "ok" in listed, note: "No registered devices" });
    }

    const staleBefore = new Date(Date.now() - STALE_ATTEMPT_MS).toISOString();
    const claim = await claimAttempt(parsed.dedupeKey, staleBefore);
    if (typeof claim !== "string") return json({ ok: false, message: claim.error }, 500);
    if (claim === "deduped") return json({ ok: true, deduped: true, delivered: 0 });

    if (plan.insertInbox) {
      const inbox = await insertInbox(parsed);
      if ("error" in inbox) {
        await releaseAttempt(parsed.dedupeKey);
        return json({ ok: false, message: inbox.error }, 500);
      }
    }

    const sent = await sendAndPrune(loaded.tokens, parsed);
    if ("error" in sent) {
      await releaseAttempt(parsed.dedupeKey);
      return json({ ok: false, message: sent.error, expo: sent.expo ?? null }, 502);
    }
    if (sent.credentials) {
      // The device token is still valid. A later call can deliver once a key exists.
      await releaseAttempt(parsed.dedupeKey);
      return json({
        ok: true,
        delivered: 0,
        pruned: 0,
        inbox: plan.insertInbox,
        deduped: false,
        note: "Push credentials are not configured",
        expo: sent.expo,
      });
    }

    await adminClient
      .from("push_dispatches")
      .update({ delivered_at: new Date().toISOString() })
      .eq("dedupe_key", parsed.dedupeKey);

    return json({
      ok: true,
      delivered: sent.delivered,
      pruned: sent.pruned,
      inbox: plan.insertInbox,
      deduped: false,
      expo: sent.expo,
    });
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
