import { backoffMs } from "./backoff";
import { idempotencyKey, stopIdOf } from "./idempotency";
import { parseSnapshot } from "./storage";
import {
  systemClock,
  type Clock,
  type DriverAction,
  type QueueConflict,
  type QueuedAction,
  type QueueSnapshot,
  type QueueStorage,
} from "./types";

export class OfflineQueue {
  private snapshot: QueueSnapshot = { nextSeq: 1, items: [], conflicts: [] };
  private hydrated = false;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: QueueStorage,
    private readonly clock: Clock = systemClock,
  ) {}

  async hydrate(): Promise<void> {
    const raw = await this.storage.load();
    this.snapshot = parseSnapshot(raw);
    // A crash mid-send leaves in_flight. Those go back to pending so replay can finish.
    this.snapshot.items = this.snapshot.items.map((item) =>
      item.status === "in_flight" ? { ...item, status: "pending" as const } : item,
    );
    this.hydrated = true;
    await this.persist();
  }

  isHydrated(): boolean {
    return this.hydrated;
  }

  snapshotNow(): QueueSnapshot {
    return {
      nextSeq: this.snapshot.nextSeq,
      items: this.snapshot.items.map((item) => ({ ...item, action: { ...item.action } })),
      conflicts: this.snapshot.conflicts.map((item) => ({ ...item })),
    };
  }

  pending(userId: string): QueuedAction[] {
    return this.snapshot.items.filter((item) => item.userId === userId && item.status !== "conflict").sort((a, b) => a.seq - b.seq);
  }

  conflicts(userId: string): QueueConflict[] {
    return this.snapshot.conflicts.filter((item) => item.userId === userId);
  }

  async enqueue(userId: string, action: DriverAction): Promise<QueuedAction> {
    this.assertHydrated();
    const id = idempotencyKey(userId, action);
    const existing = this.snapshot.items.find((item) => item.id === id);
    if (existing) return existing;
    const item: QueuedAction = {
      id,
      seq: this.snapshot.nextSeq,
      userId,
      createdAt: this.clock.iso(),
      tries: 0,
      nextAttemptAt: 0,
      status: "pending",
      action,
    };
    this.snapshot.nextSeq += 1;
    this.snapshot.items.push(item);
    await this.persist();
    return item;
  }

  nextReady(userId: string, now = this.clock.now()): QueuedAction | null {
    const pending = this.pending(userId);
    const next = pending[0];
    if (!next) return null;
    if (next.nextAttemptAt > now) return null;
    return next;
  }

  async markInFlight(id: string): Promise<void> {
    this.patch(id, { status: "in_flight" });
    await this.persist();
  }

  async markSent(id: string): Promise<void> {
    this.snapshot.items = this.snapshot.items.filter((item) => item.id !== id);
    await this.persist();
  }

  async markRetry(id: string, busy = false): Promise<void> {
    const item = this.snapshot.items.find((row) => row.id === id);
    if (!item) return;
    const tries = item.tries + 1;
    this.patch(id, {
      status: "pending",
      tries: busy ? tries : item.tries,
      nextAttemptAt: this.clock.now() + backoffMs(busy ? tries : Math.max(item.tries, 0)),
    });
    await this.persist();
  }

  async markConflict(id: string, conflict: Omit<QueueConflict, "id" | "userId" | "action" | "at"> & { at?: string }): Promise<QueueConflict | null> {
    const item = this.snapshot.items.find((row) => row.id === id);
    if (!item) return null;
    const stopId = conflict.stopId ?? stopIdOf(item.action);
    const record: QueueConflict = {
      id: item.id,
      userId: item.userId,
      stopId,
      kind: conflict.kind,
      message: conflict.message,
      action: item.action,
      at: conflict.at ?? this.clock.iso(),
    };
    // Later work at the same stop depended on this one. Drop it with the conflict.
    this.snapshot.items = this.snapshot.items.filter((row) => {
      if (row.id === id) return false;
      if (row.userId !== item.userId) return true;
      if (stopId && stopIdOf(row.action) === stopId) return false;
      return true;
    });
    this.snapshot.conflicts = [...this.snapshot.conflicts.filter((row) => row.id !== record.id), record];
    await this.persist();
    return record;
  }

  async dismissConflict(id: string): Promise<void> {
    this.snapshot.conflicts = this.snapshot.conflicts.filter((row) => row.id !== id);
    await this.persist();
  }

  async forceRetry(userId: string): Promise<void> {
    this.snapshot.items = this.snapshot.items.map((item) =>
      item.userId === userId ? { ...item, status: "pending", nextAttemptAt: 0 } : item,
    );
    await this.persist();
  }

  private patch(id: string, change: Partial<QueuedAction>): void {
    this.snapshot.items = this.snapshot.items.map((item) => (item.id === id ? { ...item, ...change } : item));
  }

  private persist(): Promise<void> {
    const payload = JSON.stringify(this.snapshot);
    this.writing = this.writing.then(() => this.storage.save(payload));
    return this.writing;
  }

  private assertHydrated(): void {
    if (!this.hydrated) throw new Error("Offline queue must hydrate before use.");
  }
}
