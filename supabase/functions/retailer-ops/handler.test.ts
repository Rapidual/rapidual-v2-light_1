import { describe, expect, it } from "vitest";
import { handleRetailerOps, type Rpc } from "./handler.ts";

function post(body: unknown, auth = true) {
  return new Request("https://example.test/retailer-ops", {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: "Bearer test" } : {}) },
    body: JSON.stringify(body),
  });
}

function deps(rpc: Rpc, signedIn = true) {
  return {
    rpc,
    caller: async () => (signedIn ? { id: "a9400000-0000-4000-8000-000000000003" } : null),
  };
}

describe("retailer-ops", () => {
  it("refuses a caller who isn't signed in", async () => {
    const res = await handleRetailerOps(post({ action: "status" }, false), deps(async () => ({ data: false, error: null }), false));
    expect(res.status).toBe(401);
  });

  it("reports the switch without writing", async () => {
    const calls: string[] = [];
    const res = await handleRetailerOps(post({ action: "status" }), deps(async (name) => {
      calls.push(name);
      return { data: false, error: null };
    }));
    expect(await res.json()).toEqual({ ok: true, enabled: false });
    expect(calls).toEqual(["retailer_ops"]);
  });

  it("stays closed while the switch is off", async () => {
    const res = await handleRetailerOps(post({ action: "statement", store_id: "b9400000-0000-4000-8000-000000000001", period_start: "2026-12-01", period_end: "2026-12-07" }), deps(async () => ({ data: false, error: null })));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, code: "off" });
  });

  it("refuses a CSV with a bad row before the database is asked to save it", async () => {
    const calls: string[] = [];
    const res = await handleRetailerOps(post({ action: "ingest_csv", store_id: "b9400000-0000-4000-8000-000000000001", csv: "name,price\nCandle,ask\n" }), deps(async (name) => {
      calls.push(name);
      return { data: true, error: null };
    }));
    expect(res.status).toBe(400);
    expect(calls).toEqual(["retailer_ops"]);
    const body = await res.json() as { problems: { line: number }[] };
    expect(body.problems[0]?.line).toBe(2);
  });

  it("sends a clean CSV on as catalog rows", async () => {
    let rows: unknown;
    const res = await handleRetailerOps(post({
      action: "ingest_csv",
      store_id: "b9400000-0000-4000-8000-000000000001",
      csv: "sku,name,price,barcode,qty\nC1,Candle,12.50,01234567,4\n",
    }), deps(async (name, args) => {
      if (name === "retailer_ops") return { data: true, error: null };
      rows = args.p_rows;
      return { data: { added: 1, updated: 0 }, error: null };
    }));
    expect(res.status).toBe(200);
    expect(rows).toEqual([{ external_id: "C1", name: "Candle", description: null, price_cents: 1250, image_url: null, stock: 4, barcode: "01234567" }]);
  });
});
