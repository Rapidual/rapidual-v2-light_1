import type { QueueSnapshot, QueueStorage } from "./types";

export const EMPTY_SNAPSHOT: QueueSnapshot = { nextSeq: 1, items: [], conflicts: [] };

export function memoryStorage(initial: string | null = null): QueueStorage & { value: string | null } {
  const box = {
    value: initial,
    async load() {
      return box.value;
    },
    async save(value: string) {
      box.value = value;
    },
  };
  return box;
}

export function parseSnapshot(raw: string | null): QueueSnapshot {
  if (!raw) return { ...EMPTY_SNAPSHOT, items: [], conflicts: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<QueueSnapshot>;
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const conflicts = Array.isArray(parsed.conflicts) ? parsed.conflicts : [];
    const nextSeq = typeof parsed.nextSeq === "number" && parsed.nextSeq > 0 ? parsed.nextSeq : items.length + 1;
    return { nextSeq, items, conflicts };
  } catch {
    return { ...EMPTY_SNAPSHOT, items: [], conflicts: [] };
  }
}
