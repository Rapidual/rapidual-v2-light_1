import type { Channel, Milestone, ProviderResult, RenderedMessage } from "../types.ts";

export interface PushTarget {
  token: string;
  bundleId: string;
}

export interface SmsTarget {
  to: string;
}

export interface EmailTarget {
  to: string;
}

export interface PushSendInput {
  target: PushTarget;
  message: RenderedMessage;
  milestone: Milestone;
  orderId: string;
  idempotencyKey: string;
  ttlSeconds: number | null;
  url?: string | null;
}

export interface SmsSendInput {
  target: SmsTarget;
  message: RenderedMessage;
  idempotencyKey: string;
}

export interface EmailSendInput {
  target: EmailTarget;
  message: RenderedMessage;
  idempotencyKey: string;
}

export interface PushAdapter {
  channel: "push";
  send(input: PushSendInput): Promise<ProviderResult>;
}

export interface SmsAdapter {
  channel: "sms";
  send(input: SmsSendInput): Promise<ProviderResult>;
}

export interface EmailAdapter {
  channel: "email";
  send(input: EmailSendInput): Promise<ProviderResult>;
}

export interface ChannelAdapters {
  push: PushAdapter;
  sms: SmsAdapter;
  email: EmailAdapter;
}

export function dryRunId(channel: Channel, idempotencyKey: string): string {
  return `dry_${channel}_${idempotencyKey}`;
}
