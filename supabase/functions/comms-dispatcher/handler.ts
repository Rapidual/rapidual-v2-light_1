import { json } from "../_shared/cors.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import {
  adaptersFromEnv,
  commsEngineEnabled,
  dispatchOutboxRow,
  isMilestone,
  type Channel,
  type ChannelPreferences,
  type MilestoneFacts,
  type OutboxRow,
} from "../../../packages/notifications/src/index.ts";

export interface ClaimedRow {
  id: string;
  idempotency_key: string;
  order_id: string;
  user_id: string;
  milestone: string;
  channel: string;
  status: string;
  attempt_count: number;
  next_attempt_at: string | null;
  provider_message_id: string | null;
  error_code: string | null;
  facts: Record<string, unknown> | null;
}

export interface DispatcherDeps {
  secret: string | null;
  now: () => Date;
  flag: () => Promise<unknown>;
  claim: (limit: number) => Promise<ClaimedRow[]>;
  preferences: (userId: string) => Promise<ChannelPreferences>;
  contact: (userId: string) => Promise<{ pushToken: string | null; phone: string | null; email: string | null }>;
  finish: (input: {
    id: string;
    status: string;
    attemptCount: number;
    nextAttemptAt: string | null;
    providerMessageId: string | null;
    errorCode: string | null;
  }) => Promise<void>;
  deactivateToken: (token: string, reason: string) => Promise<void>;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

function asChannel(value: string): Channel | null {
  return value === "push" || value === "sms" || value === "email" ? value : null;
}

function factsOf(orderId: string, raw: Record<string, unknown> | null): MilestoneFacts {
  const facts = raw ?? {};
  return {
    orderId,
    driverName: typeof facts.driverName === "string" ? facts.driverName : null,
    bagCount: typeof facts.bagCount === "number" ? facts.bagCount : null,
    etaMinutes: typeof facts.etaMinutes === "number" ? facts.etaMinutes : null,
    podUrl: typeof facts.podUrl === "string" ? facts.podUrl : null,
    originalItem: typeof facts.originalItem === "string" ? facts.originalItem : null,
    substituteItem: typeof facts.substituteItem === "string" ? facts.substituteItem : null,
    approvalUrl: typeof facts.approvalUrl === "string" ? facts.approvalUrl : null,
    trackUrl: typeof facts.trackUrl === "string" ? facts.trackUrl : null,
  };
}

function toOutbox(row: ClaimedRow): OutboxRow | null {
  const channel = asChannel(row.channel);
  if (!channel || !isMilestone(row.milestone)) return null;
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    orderId: row.order_id,
    userId: row.user_id,
    milestone: row.milestone,
    channel,
    status: "sending",
    attemptCount: row.attempt_count,
    nextAttemptAt: row.next_attempt_at,
    providerMessageId: row.provider_message_id,
    errorCode: row.error_code,
    facts: factsOf(row.order_id, row.facts),
  };
}

export async function handleDispatch(req: Request, deps: DispatcherDeps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-job-signature"), deps.secret, deps.now()))) {
    return json({ ok: false, code: "forbidden" }, 403);
  }
  if (!commsEngineEnabled(await deps.flag())) {
    return json({ ok: true, skipped: true, code: "off" });
  }

  const claimed = await deps.claim(20);
  const adapters = adaptersFromEnv(deps.env, deps.fetchImpl ?? fetch);
  let sent = 0;
  let deferred = 0;
  let dead = 0;
  for (const raw of claimed) {
    const row = toOutbox(raw);
    if (!row) {
      await deps.finish({
        id: raw.id, status: "dead", attemptCount: raw.attempt_count + 1,
        nextAttemptAt: null, providerMessageId: null, errorCode: "invalid_row",
      });
      dead += 1;
      continue;
    }
    const prefs = await deps.preferences(row.userId);
    const contact = await deps.contact(row.userId);
    const outcome = await dispatchOutboxRow({
      now: deps.now(),
      row,
      prefs,
      contact: { ...contact, bundleId: deps.env.APNS_BUNDLE_ID?.trim() || "com.rapidual.consumer" },
      adapters,
    });
    await deps.finish({
      id: row.id,
      status: outcome.status,
      attemptCount: outcome.attemptCount,
      nextAttemptAt: outcome.nextAttemptAt,
      providerMessageId: outcome.providerMessageId,
      errorCode: outcome.errorCode,
    });
    if (outcome.deactivateToken && contact.pushToken) {
      await deps.deactivateToken(contact.pushToken, outcome.errorCode ?? "invalid_token");
    }
    if (outcome.status === "sent") sent += 1;
    else if (outcome.status === "deferred") deferred += 1;
    else if (outcome.status === "dead") dead += 1;
  }
  return json({ ok: true, claimed: claimed.length, sent, deferred, dead });
}
