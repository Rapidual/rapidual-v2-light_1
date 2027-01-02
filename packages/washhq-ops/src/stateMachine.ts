import { hamperCode } from "../../shared/src/hamper.ts";
import {
  BAG_STAGES,
  HAPPY_PATH,
  type BagStage,
  type TransitionResult,
} from "./types.ts";

const STAGE_SET = new Set<string>(BAG_STAGES);

export function isBagStage(value: string): value is BagStage {
  return STAGE_SET.has(value);
}

/** Legal edges. Same-stage is refused so a double scan cannot hide a missed step. */
export const TRANSITIONS: Record<BagStage, readonly BagStage[]> = {
  intake: ["washing", "hold_damage_check"],
  washing: ["drying", "hold_damage_check", "rewash_required"],
  drying: ["folding", "hold_damage_check", "rewash_required"],
  folding: ["qc_check", "hold_damage_check", "rewash_required"],
  qc_check: ["staged_bin", "hold_damage_check", "rewash_required"],
  staged_bin: ["driver_handoff", "hold_damage_check"],
  driver_handoff: [],
  hold_damage_check: ["intake", "washing", "drying", "folding", "qc_check", "staged_bin", "rewash_required"],
  rewash_required: ["washing"],
};

export function nextHappyStage(stage: BagStage): BagStage | null {
  const index = HAPPY_PATH.indexOf(stage);
  if (index < 0 || index === HAPPY_PATH.length - 1) return null;
  return HAPPY_PATH[index + 1] ?? null;
}

export function canTransition(from: BagStage, to: BagStage): boolean {
  return TRANSITIONS[from].includes(to);
}

const BIN_CODE = /^[A-Z][0-9]{1,2}-[0-9]{2}$/;

export function normalizeBinCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return BIN_CODE.test(code) ? code : null;
}

export interface AdvanceInput {
  from: BagStage;
  to: BagStage;
  heldFrom?: BagStage | null;
  binCode?: string | null;
  currentBin?: string | null;
}

/**
 * Strict plant move. Staging a bag requires a bin. Leaving the bin for a
 * driver clears it. A damage hold remembers the stage it interrupted.
 */
export function advanceBag(input: AdvanceInput): TransitionResult {
  const { from, to } = input;
  if (!isBagStage(from) || !isBagStage(to)) {
    return { ok: false, reason: "Unknown plant stage" };
  }
  if (from === to) {
    return { ok: false, reason: `Bag is already ${from}` };
  }
  if (from === "driver_handoff") {
    return { ok: false, reason: "This bag already left with a driver" };
  }
  if (!canTransition(from, to)) {
    return { ok: false, reason: `Cannot move a bag from ${from} to ${to}` };
  }

  if (from === "hold_damage_check" && to !== "rewash_required") {
    const resume = input.heldFrom ?? null;
    if (!resume) return { ok: false, reason: "Damage hold is missing the stage to resume" };
    if (to !== resume) {
      return { ok: false, reason: `Resume the bag at ${resume}, or send it to rewash` };
    }
  }

  let binCode = input.currentBin ?? null;
  if (to === "staged_bin") {
    const assigned = input.binCode ? normalizeBinCode(input.binCode) : binCode;
    if (!assigned) return { ok: false, reason: "Assign a staging bin before this bag can wait for a driver" };
    binCode = assigned;
  }
  if (from === "staged_bin" && to === "driver_handoff") {
    if (!binCode) return { ok: false, reason: "This bag has no staging bin to hand off from" };
    binCode = null;
  }
  if (to === "hold_damage_check" || to === "rewash_required") {
    binCode = to === "rewash_required" ? null : binCode;
  }

  const heldFrom =
    to === "hold_damage_check"
      ? from === "hold_damage_check"
        ? (input.heldFrom ?? null)
        : from
      : to === "rewash_required"
        ? null
        : from === "hold_damage_check"
          ? null
          : (input.heldFrom ?? null);

  return { ok: true, from, to, heldFrom, binCode };
}

/** One scan at a station advances the happy path. Exceptions need an explicit action. */
export function scanAdvanceTarget(stage: BagStage): BagStage | null {
  if (stage === "hold_damage_check" || stage === "rewash_required" || stage === "driver_handoff") {
    return null;
  }
  return nextHappyStage(stage);
}

/** A hamper's own code, or an order's bag tag. */
export function parseScanPayload(raw: string): string {
  const hamper = hamperCode(raw);
  if (hamper) return hamper;
  return raw.trim().toUpperCase().replace(/[\s\u2013\u2014-]+/g, "-").replace(/^-|-$/g, "");
}

export function isBagTag(tag: string): boolean {
  return /^RPL-[0-9A-Z]{8}-B[0-9]+$/.test(tag) || /^RPD[0-9A-Z]{6}$/.test(tag);
}
