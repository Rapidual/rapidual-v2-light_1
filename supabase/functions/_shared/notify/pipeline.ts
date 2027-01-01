import { emailFromNotice, renderNotice } from "./copy.ts";
import { channelKey, eventKey } from "./idempotency.ts";
import type {
  EmailAdapter,
  IdempotencyStore,
  NotifyFlags,
  NotifyRequest,
  PushAdapter,
  SendResult,
} from "./types.ts";

export interface PipelineDeps {
  flags: NotifyFlags;
  store: IdempotencyStore;
  push: PushAdapter;
  email: EmailAdapter;
  from: string | null;
  escalateTo: string | null;
  tokensFor: (userId: string) => Promise<string[]>;
  /** Why this one stays quiet, or null: the app already sends it, or they turned it off. */
  heldFor: (event: NotifyRequest["event"], channel: "push" | "email", userId: string | null) => Promise<string | null>;
}

export interface ChannelOutcome {
  channel: "push" | "email";
  skipped: string | null;
  result: SendResult | null;
}

export interface PipelineResult {
  enabled: boolean;
  event: string;
  subjectId: string;
  deduped: boolean;
  channels: ChannelOutcome[];
}

async function sendPush(deps: PipelineDeps, req: NotifyRequest, title: string, body: string, url: string | null): Promise<ChannelOutcome> {
  if (!deps.flags.push) return { channel: "push", skipped: "push is off", result: null };
  const userId = req.facts.userId;
  if (!userId) return { channel: "push", skipped: "no user", result: null };
  const held = await deps.heldFor(req.event, "push", userId);
  if (held) return { channel: "push", skipped: held, result: null };
  const key = channelKey(eventKey(req.event, req.subjectId), "push");
  if (!(await deps.store.claim(key, userId))) return { channel: "push", skipped: "already sent", result: null };
  const tokens = await deps.tokensFor(userId);
  if (tokens.length === 0) {
    await deps.store.release(key);
    return { channel: "push", skipped: "no devices", result: null };
  }
  let last: SendResult | null = null;
  let failed = false;
  for (const token of tokens) {
    last = await deps.push.send({ token, title, body, url, idempotencyKey: key, userId });
    if (!last.ok) failed = true;
  }
  if (failed) await deps.store.release(key);
  return { channel: "push", skipped: null, result: last };
}

async function sendEmail(deps: PipelineDeps, req: NotifyRequest, notice: ReturnType<typeof renderNotice>): Promise<ChannelOutcome> {
  if (!deps.flags.email) return { channel: "email", skipped: "email is off", result: null };
  const key = channelKey(eventKey(req.event, req.subjectId), "email");
  const payload = emailFromNotice(notice, deps.from ?? "", key, deps.escalateTo);
  if (!payload) return { channel: "email", skipped: "no recipient or sender", result: null };
  const held = await deps.heldFor(req.event, "email", req.facts.userId ?? null);
  if (held) return { channel: "email", skipped: held, result: null };
  if (!(await deps.store.claim(key, req.event === "report.escalated" ? null : req.facts.userId ?? null))) return { channel: "email", skipped: "already sent", result: null };
  const result = await deps.email.send(payload);
  if (!result.ok) await deps.store.release(key);
  return { channel: "email", skipped: null, result };
}

/** One event, at most one push and one email. The flag being off sends nothing. */
export async function dispatchNotice(deps: PipelineDeps, req: NotifyRequest): Promise<PipelineResult> {
  if (!deps.flags.enabled) {
    return { enabled: false, event: req.event, subjectId: req.subjectId, deduped: false, channels: [] };
  }
  const notice = renderNotice(req, deps.from ?? "");
  const channels: ChannelOutcome[] = [];
  if (req.event !== "report.escalated") {
    channels.push(await sendPush(deps, req, notice.title, notice.body, notice.url));
  } else {
    channels.push({ channel: "push", skipped: "escalations are email", result: null });
  }
  channels.push(await sendEmail(deps, req, notice));
  const attempted = channels.filter((channel) => channel.skipped !== "escalations are email" && channel.skipped !== "push is off" && channel.skipped !== "email is off");
  const deduped = attempted.length > 0 && attempted.every((channel) => channel.skipped === "already sent");
  return { enabled: true, event: req.event, subjectId: req.subjectId, deduped, channels };
}
