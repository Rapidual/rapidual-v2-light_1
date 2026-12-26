import { describe, expect, it } from "vitest";
import { BulkScanSession } from "./scanner";

describe("WashHQ bulk scanner", () => {
  it("counts unique bags and ignores a duplicate scan", () => {
    const session = new BulkScanSession("intake", 3);
    expect(session.scan("RPL-AAA-B1", 1000)).toMatchObject({ ok: true, count: 1 });
    expect(session.scan("RPL-AAA-B1", 4000)).toMatchObject({ ok: false, reason: "duplicate", count: 1 });
    expect(session.scan("rpl-aaa-b2", 8000)).toMatchObject({ ok: true, count: 2 });
    const last = session.scan("RPL-AAA-B3", 12_000);
    expect(last).toMatchObject({ ok: true, count: 3, complete: true });
    expect(session.remaining()).toBe(0);
  });

  it("locks the camera so one bag in view is not counted twice in a burst", () => {
    const session = new BulkScanSession("handoff", 2);
    expect(session.scan("BAG-1", 1000).ok).toBe(true);
    expect(session.scan("BAG-2", 1200)).toMatchObject({ ok: false, reason: "locked" });
    expect(session.count()).toBe(1);
  });

  it("starts from bags already scanned on this phone", () => {
    const session = new BulkScanSession("intake", 2, ["RPL-AAA-B1"]);
    expect(session.count()).toBe(1);
    expect(session.scan("RPL-AAA-B1", 5000)).toMatchObject({ ok: false, reason: "duplicate" });
  });
});
