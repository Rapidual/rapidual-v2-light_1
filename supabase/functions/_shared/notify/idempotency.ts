import type { IdempotencyStore } from "./types.ts";

/** In-process claims. Dry-run and tests use this. Live retries also send a provider idempotency key. */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly keys = new Set<string>();

  claim(key: string): Promise<boolean> {
    if (this.keys.has(key)) return Promise.resolve(false);
    this.keys.add(key);
    return Promise.resolve(true);
  }

  release(key: string): Promise<void> {
    this.keys.delete(key);
    return Promise.resolve();
  }

  has(key: string): boolean {
    return this.keys.has(key);
  }
}

export function channelKey(base: string, channel: "push" | "email"): string {
  return `${base}:${channel}`;
}

export function eventKey(event: string, subjectId: string): string {
  return `txn:${event}:${subjectId}`;
}
