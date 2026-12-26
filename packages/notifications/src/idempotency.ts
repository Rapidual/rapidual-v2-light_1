import type { Channel, Milestone } from "./types.ts";

/** One send per order, milestone, and channel. Retries reuse the same key. */
export function idempotencyKey(orderId: string, milestone: Milestone, channel: Channel): string {
  return `${orderId}:${milestone}:${channel}`;
}

export function parseIdempotencyKey(key: string): { orderId: string; milestone: string; channel: string } | null {
  const parts = key.split(":");
  if (parts.length !== 3) return null;
  const [orderId, milestone, channel] = parts;
  if (!orderId || !milestone || !channel) return null;
  return { orderId, milestone, channel };
}
