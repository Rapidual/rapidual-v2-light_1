import { describe, expect, it } from "vitest";
import {
  applyCheckrEvent,
  hmacSha256Hex,
  parseCheckrEvent,
  signedByCheckr,
  statusFromCheckrEvent,
} from "./checkr.ts";

const KEY = "checkr-webhook-test-key";

const eventBody = (over: Record<string, unknown> = {}) => JSON.stringify({
  id: "evt_00000001",
  object: "event",
  type: "report.completed",
  created_at: "2026-12-28T18:00:00Z",
  data: {
    object: {
      id: "report0001",
      object: "report",
      candidate_id: "candidate01",
      status: "complete",
      result: "clear",
      ...over,
    },
  },
});

describe("Checkr HMAC signature verification", () => {
  it("accepts a signature of the exact body", async () => {
    const body = eventBody();
    const signature = await hmacSha256Hex(body, KEY);
    expect(await signedByCheckr(body, signature, KEY)).toBe(true);
    expect(await signedByCheckr(body, signature.toUpperCase(), KEY)).toBe(true);
  });

  it("rejects a missing, truncated, or forged signature", async () => {
    const body = eventBody();
    expect(await signedByCheckr(body, null, KEY)).toBe(false);
    expect(await signedByCheckr(body, "0".repeat(64), KEY)).toBe(false);
    expect(await signedByCheckr(body, await hmacSha256Hex(body, "other-key"), KEY)).toBe(false);
    expect(await signedByCheckr(`${body} `, await hmacSha256Hex(body, KEY), KEY)).toBe(false);
  });
});

describe("Checkr event application", () => {
  const current = {
    driverId: "d1",
    checkrCandidateId: "candidate01",
    checkrReportId: null,
    status: "pending" as const,
    lastEventId: null,
    updatedAt: "2026-12-28T12:00:00Z",
  };

  it("maps a completed clear report and ignores a replay of the same event", () => {
    const event = parseCheckrEvent(eventBody());
    expect(statusFromCheckrEvent(event)).toBe("clear");
    const first = applyCheckrEvent(current, event, "2026-12-28T18:00:01Z");
    expect(first).toMatchObject({ applied: true, reason: "updated" });
    expect(first.next?.status).toBe("clear");
    const replay = applyCheckrEvent(first.next, event, "2026-12-28T18:05:00Z");
    expect(replay).toMatchObject({ applied: false, reason: "duplicate" });
    expect(replay.next?.status).toBe("clear");
  });

  it("does not let an older event replace a newer status", () => {
    const newer = applyCheckrEvent(current, parseCheckrEvent(eventBody()), "2026-12-28T18:00:01Z").next!;
    const stale = parseCheckrEvent(JSON.stringify({
      id: "evt_00000000",
      type: "report.updated",
      created_at: "2026-12-28T11:00:00Z",
      data: { object: { id: "report0001", object: "report", candidate_id: "candidate01", status: "pending" } },
    }));
    const result = applyCheckrEvent(newer, stale, "2026-12-28T19:00:00Z");
    expect(result).toMatchObject({ applied: false, reason: "stale" });
    expect(result.next?.status).toBe("clear");
  });
});
