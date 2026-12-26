import { decide } from "./conflicts";
import { ConnectivityMonitor } from "./connectivity";
import { OfflineQueue } from "./queue";
import { systemClock, type ActionTransport, type Clock, type Connectivity, type SyncStatus } from "./types";

export interface SyncEngineOptions {
  queue: OfflineQueue;
  transport: ActionTransport;
  connectivity: ConnectivityMonitor;
  clock?: Clock;
  userId: () => string | null;
}

/**
 * Ordered, idempotent replay. Network failures pause the queue with backoff.
 * Conflicts never overwrite a newer server state.
 */
export class SyncEngine {
  private syncing = false;
  private inflight: Promise<void> | null = null;
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsub: (() => void) | null = null;
  private readonly listeners = new Set<(status: SyncStatus) => void>();
  private readonly clock: Clock;

  constructor(private readonly options: SyncEngineOptions) {
    this.clock = options.clock ?? systemClock;
  }

  start(): void {
    this.unsub?.();
    this.unsub = this.options.connectivity.subscribe((state) => {
      if (state === "online") void this.flush();
      this.emit();
    });
    if (this.options.connectivity.current() === "online") void this.flush();
    this.emit();
  }

  stop(): void {
    this.unsub?.();
    this.unsub = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  status(): SyncStatus {
    const userId = this.options.userId();
    return {
      connectivity: this.options.connectivity.current(),
      pending: userId ? this.options.queue.pending(userId).length : 0,
      conflicts: userId ? this.options.queue.conflicts(userId).length : 0,
      syncing: this.syncing,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
    };
  }

  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async forceRetry(): Promise<void> {
    const userId = this.options.userId();
    if (!userId) return;
    await this.options.queue.forceRetry(userId);
    await this.flush();
  }

  async flush(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = this.runFlush().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async runFlush(): Promise<void> {
    const userId = this.options.userId();
    if (!userId) return;
    if (this.options.connectivity.current() === "offline") {
      this.emit();
      return;
    }
    this.syncing = true;
    this.lastError = null;
    this.emit();
    try {
      for (;;) {
        const next = this.options.queue.nextReady(userId, this.clock.now());
        if (!next) {
          const waiting = this.options.queue.pending(userId)[0];
          if (waiting) this.schedule(waiting.nextAttemptAt - this.clock.now());
          break;
        }
        await this.options.queue.markInFlight(next.id);
        const inspected = await this.options.transport.inspect(userId, next.action);
        if (inspected === "offline") {
          await this.options.queue.markRetry(next.id);
          this.options.connectivity.set("offline");
          this.lastError = "You're offline. Queued work is saved on this phone.";
          break;
        }
        const decision = decide(userId, next.action, inspected);
        if (decision.kind === "already_done") {
          await this.options.queue.markSent(next.id);
          continue;
        }
        if (decision.kind === "conflict") {
          await this.options.queue.markConflict(next.id, {
            kind: decision.result.kind,
            message: decision.result.message,
            stopId: "stopId" in next.action ? next.action.stopId : null,
          });
          continue;
        }
        const applied = await this.options.transport.apply(userId, next.action);
        if (applied.result === "sent") {
          await this.options.queue.markSent(next.id);
          continue;
        }
        if (applied.result === "retry") {
          await this.options.queue.markRetry(next.id, applied.busy === true);
          this.lastError = "Couldn't reach Rapidual. Retrying.";
          const again = this.options.queue.pending(userId)[0];
          if (again) this.schedule(again.nextAttemptAt - this.clock.now());
          break;
        }
        await this.options.queue.markConflict(next.id, {
          kind: applied.kind,
          message: applied.message,
          stopId: "stopId" in next.action ? next.action.stopId : null,
        });
      }
      if (this.options.queue.pending(userId).length === 0) this.lastSyncedAt = this.clock.iso();
    } finally {
      this.syncing = false;
      this.emit();
    }
  }

  private schedule(waitMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.max(250, waitMs);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
  }

  private emit(): void {
    const status = this.status();
    for (const listener of this.listeners) listener(status);
  }
}

export function connectivityFromFlags(online: boolean): Connectivity {
  return online ? "online" : "offline";
}
