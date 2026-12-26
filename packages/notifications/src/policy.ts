import { idempotencyKey } from "./idempotency.ts";
import { isInFlight, milestoneSpec } from "./milestones.ts";
import { nextAllowedAt } from "./quietHours.ts";
import type { Channel, ChannelPreferences, DispatchDecision, Milestone, OutboxRow } from "./types.ts";

export function channelEnabled(channel: Channel, prefs: ChannelPreferences): boolean {
  if (channel === "push") return prefs.pushEnabled;
  if (channel === "sms") return prefs.smsEnabled;
  return prefs.emailEnabled;
}

export function decideDispatch(input: {
  now: Date;
  milestone: Milestone;
  channel: Channel;
  prefs: ChannelPreferences;
  existing?: Pick<OutboxRow, "status" | "idempotencyKey"> | null;
  orderId: string;
}): DispatchDecision {
  const key = idempotencyKey(input.orderId, input.milestone, input.channel);
  if (input.existing && input.existing.idempotencyKey === key && input.existing.status === "sent") {
    return { action: "dedupe", reason: "already_sent" };
  }
  if (!milestoneSpec(input.milestone).channels.includes(input.channel)) {
    return { action: "skip", reason: "channel_not_used" };
  }
  if (!channelEnabled(input.channel, input.prefs)) {
    return { action: "skip", reason: "preference_off" };
  }
  const allowed = nextAllowedAt(input.now, isInFlight(input.milestone), input.prefs.inFlightAlerts);
  if (allowed.getTime() > input.now.getTime() + 500) {
    return { action: "defer", reason: "quiet_hours", nextAttemptAt: allowed.toISOString() };
  }
  return { action: "send", reason: "ok" };
}
