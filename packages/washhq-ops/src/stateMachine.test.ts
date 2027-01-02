import { describe, expect, it } from "vitest";
import {
  advanceBag,
  canTransition,
  isBagTag,
  nextHappyStage,
  normalizeBinCode,
  parseScanPayload,
  scanAdvanceTarget,
} from "./stateMachine.ts";
import { HAPPY_PATH } from "./types.ts";

describe("bag lifecycle", () => {
  it("walks intake to driver handoff one stage at a time", () => {
    let stage = HAPPY_PATH[0]!;
    let bin: string | null = null;
    for (let i = 0; i < HAPPY_PATH.length - 1; i += 1) {
      const to = HAPPY_PATH[i + 1]!;
      const moved = advanceBag({
        from: stage,
        to,
        currentBin: bin,
        binCode: to === "staged_bin" ? "A1-01" : null,
      });
      expect(moved.ok).toBe(true);
      if (!moved.ok) return;
      stage = moved.to;
      bin = moved.binCode;
    }
    expect(stage).toBe("driver_handoff");
    expect(bin).toBeNull();
  });

  it("refuses a skipped stage, a reverse move, and a double scan", () => {
    expect(advanceBag({ from: "intake", to: "drying" }).ok).toBe(false);
    expect(advanceBag({ from: "washing", to: "intake" }).ok).toBe(false);
    expect(advanceBag({ from: "folding", to: "folding" }).ok).toBe(false);
    expect(canTransition("driver_handoff", "intake")).toBe(false);
  });

  it("requires a bin before staged_bin and frees it at handoff", () => {
    expect(advanceBag({ from: "qc_check", to: "staged_bin" }).ok).toBe(false);
    const staged = advanceBag({ from: "qc_check", to: "staged_bin", binCode: "b2-04" });
    expect(staged).toMatchObject({ ok: true, binCode: "B2-04" });
    const handed = advanceBag({ from: "staged_bin", to: "driver_handoff", currentBin: "B2-04" });
    expect(handed).toMatchObject({ ok: true, binCode: null });
  });

  it("holds for damage and resumes only the interrupted stage", () => {
    const held = advanceBag({ from: "drying", to: "hold_damage_check" });
    expect(held).toMatchObject({ ok: true, heldFrom: "drying" });
    expect(advanceBag({ from: "hold_damage_check", to: "folding", heldFrom: "drying" }).ok).toBe(false);
    expect(advanceBag({ from: "hold_damage_check", to: "drying", heldFrom: "drying" }).ok).toBe(true);
    expect(advanceBag({ from: "hold_damage_check", to: "rewash_required", heldFrom: "drying" }).ok).toBe(true);
  });

  it("sends a failed QC bag back through washing", () => {
    expect(advanceBag({ from: "qc_check", to: "rewash_required" }).ok).toBe(true);
    expect(advanceBag({ from: "rewash_required", to: "washing" }).ok).toBe(true);
    expect(advanceBag({ from: "rewash_required", to: "folding" }).ok).toBe(false);
    expect(scanAdvanceTarget("rewash_required")).toBeNull();
    expect(scanAdvanceTarget("hold_damage_check")).toBeNull();
  });

  it("reads a scanner wedge payload as a bag tag", () => {
    expect(parseScanPayload(" rpl-7kq4wmxr-b1 \n")).toBe("RPL-7KQ4WMXR-B1");
    expect(isBagTag("RPL-7KQ4WMXR-B1")).toBe(true);
    expect(isBagTag("NOT-A-TAG")).toBe(false);
    expect(parseScanPayload("rpd 4k7q-9m")).toBe("RPD4K7Q9M");
    expect(isBagTag("RPD4K7Q9M")).toBe(true);
    expect(normalizeBinCode("a1-01")).toBe("A1-01");
    expect(normalizeBinCode("bin 1")).toBeNull();
    expect(nextHappyStage("intake")).toBe("washing");
  });
});
