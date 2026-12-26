import { milestoneSpec } from "./milestones.ts";
import { decideDispatch } from "./policy.ts";
import { nextRetryAt, shouldDeadLetter } from "./retry.ts";
import { renderMilestone } from "./templates.ts";
import type { ChannelAdapters } from "./adapters/types.ts";
import type {
  Channel,
  ChannelPreferences,
  MilestoneFacts,
  OutboxRow,
  OutboxStatus,
  ProviderResult,
} from "./types.ts";

export interface DispatchContact {
  pushToken: string | null;
  bundleId: string;
  phone: string | null;
  email: string | null;
}

export interface DispatchOutcome {
  status: OutboxStatus;
  attemptCount: number;
  nextAttemptAt: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  deactivateToken: boolean;
  reason: string;
}

function destinationMissing(channel: Channel, contact: DispatchContact): boolean {
  if (channel === "push") return !contact.pushToken;
  if (channel === "sms") return !contact.phone;
  return !contact.email;
}

async function sendChannel(
  adapters: ChannelAdapters,
  row: OutboxRow,
  contact: DispatchContact,
  facts: MilestoneFacts,
): Promise<ProviderResult> {
  const message = renderMilestone(row.milestone, row.channel, facts);
  const spec = milestoneSpec(row.milestone);
  if (row.channel === "push") {
    return adapters.push.send({
      target: { token: contact.pushToken!, bundleId: contact.bundleId },
      message,
      milestone: row.milestone,
      orderId: row.orderId,
      idempotencyKey: row.idempotencyKey,
      ttlSeconds: spec.ttlSeconds,
      url: facts.podUrl || facts.approvalUrl || facts.trackUrl || null,
    });
  }
  if (row.channel === "sms") {
    return adapters.sms.send({
      target: { to: contact.phone! },
      message,
      idempotencyKey: row.idempotencyKey,
    });
  }
  return adapters.email.send({
    target: { to: contact.email! },
    message,
    idempotencyKey: row.idempotencyKey,
  });
}

export async function dispatchOutboxRow(input: {
  now: Date;
  row: OutboxRow;
  prefs: ChannelPreferences;
  contact: DispatchContact;
  adapters: ChannelAdapters;
}): Promise<DispatchOutcome> {
  const { now, row, prefs, contact, adapters } = input;
  if (row.status === "sent") {
    return {
      status: "sent",
      attemptCount: row.attemptCount,
      nextAttemptAt: null,
      providerMessageId: row.providerMessageId,
      errorCode: null,
      deactivateToken: false,
      reason: "already_sent",
    };
  }

  const decision = decideDispatch({
    now,
    milestone: row.milestone,
    channel: row.channel,
    prefs,
    existing: row,
    orderId: row.orderId,
  });

  if (decision.action === "dedupe") {
    return {
      status: "sent",
      attemptCount: row.attemptCount,
      nextAttemptAt: null,
      providerMessageId: row.providerMessageId,
      errorCode: null,
      deactivateToken: false,
      reason: decision.reason,
    };
  }
  if (decision.action === "skip") {
    return {
      status: "skipped",
      attemptCount: row.attemptCount,
      nextAttemptAt: null,
      providerMessageId: null,
      errorCode: decision.reason,
      deactivateToken: false,
      reason: decision.reason,
    };
  }
  if (decision.action === "defer") {
    return {
      status: "deferred",
      attemptCount: row.attemptCount,
      nextAttemptAt: decision.nextAttemptAt ?? null,
      providerMessageId: null,
      errorCode: null,
      deactivateToken: false,
      reason: decision.reason,
    };
  }
  if (destinationMissing(row.channel, contact)) {
    return {
      status: "dead",
      attemptCount: row.attemptCount + 1,
      nextAttemptAt: null,
      providerMessageId: null,
      errorCode: "missing_destination",
      deactivateToken: false,
      reason: "missing_destination",
    };
  }

  const result = await sendChannel(adapters, row, contact, row.facts);
  const attemptCount = row.attemptCount + 1;
  if (result.ok) {
    return {
      status: "sent",
      attemptCount,
      nextAttemptAt: null,
      providerMessageId: result.providerMessageId,
      errorCode: null,
      deactivateToken: false,
      reason: result.dryRun ? "dry_run" : "sent",
    };
  }
  if (shouldDeadLetter(attemptCount, result.failureClass)) {
    return {
      status: "dead",
      attemptCount,
      nextAttemptAt: null,
      providerMessageId: null,
      errorCode: result.errorCode,
      deactivateToken: Boolean(result.deactivateToken),
      reason: "dead_letter",
    };
  }
  return {
    status: "failed",
    attemptCount,
    nextAttemptAt: nextRetryAt(now, attemptCount).toISOString(),
    providerMessageId: null,
    errorCode: result.errorCode,
    deactivateToken: Boolean(result.deactivateToken),
    reason: "retry",
  };
}
