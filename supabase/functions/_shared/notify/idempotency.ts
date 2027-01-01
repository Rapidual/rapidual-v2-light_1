import type { IdempotencyStore } from "./types.ts";

/** In-process claims, for tests. It forgets when the function restarts, so the live one keeps its claims in the database. */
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

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Claims kept in private.txn_notices, so a message goes once even when the function restarts or two run at the same time. */
export class DatabaseIdempotencyStore implements IdempotencyStore {
  constructor(private readonly rpc: Rpc) {}

  async claim(key: string, userId: string | null = null): Promise<boolean> {
    const { data, error } = await this.rpc("claim_txn_notice", { p_key: key, p_user: userId });
    // Not knowing isn't a yes. It can go on the next scan.
    if (error) throw new Error(`claim_txn_notice: ${error.message}`);
    return data === true;
  }

  async release(key: string): Promise<void> {
    const { error } = await this.rpc("release_txn_notice", { p_key: key });
    if (error) throw new Error(`release_txn_notice: ${error.message}`);
  }
}

export function channelKey(base: string, channel: "push" | "email"): string {
  return `${base}:${channel}`;
}

export function eventKey(event: string, subjectId: string): string {
  return `txn:${event}:${subjectId}`;
}
