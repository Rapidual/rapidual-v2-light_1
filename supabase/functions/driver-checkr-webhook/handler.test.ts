import { describe, expect, it } from "vitest";
import { hmacSha256Hex } from "../../../packages/driver-compliance/src/index.ts";
import { handleRequest, type Deps } from "./handler.ts";

const KEY = "checkr-webhook-test-key";

const bodyFor = (id = "evt_00000001") => JSON.stringify({
  id,
  type: "report.completed",
  created_at: "2026-12-28T18:00:00Z",
  data: { object: { id: "report0001", object: "report", candidate_id: "candidate01", status: "complete", result: "clear" } },
});

function world(over: Partial<Deps> = {}) {
  const saved: string[] = [];
  const current = {
    driverId: "d1",
    checkrCandidateId: "candidate01",
    checkrReportId: null as string | null,
    status: "pending" as const,
    lastEventId: null as string | null,
    updatedAt: "2026-12-28T12:00:00Z",
  };
  const deps: Deps = {
    webhookKey: KEY,
    now: () => new Date("2026-12-28T18:00:01Z"),
    find: async (candidate) => candidate === "candidate01" ? { ...current, lastEventId: saved[0] ?? null, status: saved.length ? "clear" : "pending" } : null,
    save: async (row) => { saved.push(row.lastEventId ?? ""); current.status = row.status; current.lastEventId = row.lastEventId; },
    ...over,
  };
  const post = async (body: string, signature?: string | null) => {
    const headers = new Headers();
    if (signature !== null) headers.set("x-checkr-signature", signature ?? await hmacSha256Hex(body, KEY));
    return handleRequest(new Request("https://x.test", { method: "POST", body, headers }), deps);
  };
  return { saved, post };
}

describe("driver-checkr-webhook", () => {
  it("saves a signed clear report once", async () => {
    const { saved, post } = world();
    const body = bodyFor();
    expect((await post(body)).status).toBe(200);
    expect(saved).toEqual(["evt_00000001"]);
    expect(await (await post(body)).json()).toMatchObject({ ok: true, applied: false, reason: "duplicate" });
    expect(saved).toEqual(["evt_00000001"]);
  });

  it("rejects a forged signature and changes nothing", async () => {
    const { saved, post } = world();
    expect((await post(bodyFor(), "0".repeat(64))).status).toBe(403);
    expect(saved).toEqual([]);
  });
});
