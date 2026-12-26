export type ScanMode = "intake" | "handoff";

export type ScanReject = "empty" | "duplicate" | "locked";

export interface ScanAccept {
  ok: true;
  tag: string;
  count: number;
  expected: number | null;
  complete: boolean;
}

export interface ScanRefuse {
  ok: false;
  reason: ScanReject;
  tag: string;
  count: number;
}

export type ScanOutcome = ScanAccept | ScanRefuse;

const LOCK_MS = 700;
const SAME_CODE_MS = 2500;

export function cleanScanTag(raw: string): string {
  return raw.toUpperCase().replace(/[\s\u2013\u2014-]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Continuous WashHQ scanning. A bag still in view is not a second bag.
 * Duplicate tags never increment the count.
 */
export class BulkScanSession {
  readonly mode: ScanMode;
  readonly expected: number | null;
  private readonly seen = new Set<string>();
  private last: { tag: string; at: number } = { tag: "", at: 0 };

  constructor(mode: ScanMode, expected: number | null = null, already: readonly string[] = []) {
    this.mode = mode;
    this.expected = expected;
    for (const tag of already) this.seen.add(cleanScanTag(tag));
  }

  count(): number {
    return this.seen.size;
  }

  tags(): string[] {
    return [...this.seen];
  }

  remaining(): number | null {
    if (this.expected == null) return null;
    return Math.max(0, this.expected - this.seen.size);
  }

  scan(raw: string, now = Date.now()): ScanOutcome {
    const tag = cleanScanTag(raw);
    if (!tag) return { ok: false, reason: "empty", tag, count: this.seen.size };
    const since = now - this.last.at;
    if (since < LOCK_MS) return { ok: false, reason: "locked", tag, count: this.seen.size };
    if (this.seen.has(tag) || (tag === this.last.tag && since < SAME_CODE_MS)) {
      this.last = { tag, at: now };
      return { ok: false, reason: "duplicate", tag, count: this.seen.size };
    }
    this.seen.add(tag);
    this.last = { tag, at: now };
    const expected = this.expected;
    return {
      ok: true,
      tag,
      count: this.seen.size,
      expected,
      complete: expected != null && this.seen.size >= expected,
    };
  }
}
