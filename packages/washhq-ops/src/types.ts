/** Plant stages a bag can occupy. Happy path is left to right. */
export const BAG_STAGES = [
  "intake",
  "washing",
  "drying",
  "folding",
  "qc_check",
  "staged_bin",
  "driver_handoff",
  "hold_damage_check",
  "rewash_required",
] as const;

export type BagStage = (typeof BAG_STAGES)[number];

export const HAPPY_PATH: readonly BagStage[] = [
  "intake",
  "washing",
  "drying",
  "folding",
  "qc_check",
  "staged_bin",
  "driver_handoff",
];

export const EXCEPTION_STAGES: readonly BagStage[] = ["hold_damage_check", "rewash_required"];

export const STAGE_LABEL: Record<BagStage, string> = {
  intake: "Intake",
  washing: "Washing",
  drying: "Drying",
  folding: "Folding",
  qc_check: "QC check",
  staged_bin: "Staged bin",
  driver_handoff: "Driver handoff",
  hold_damage_check: "Hold: damage check",
  rewash_required: "Rewash required",
};

export type SlaBand = "on_track" | "warning" | "overdue" | "done";

export interface CareFlags {
  detergent?: string;
  fold?: string;
  waterTemp?: string;
  starchShirts?: boolean;
  separateDelicates?: boolean;
  hangDry?: boolean;
  notes?: string;
}

export interface BagSnapshot {
  bagId: string;
  tagId: string;
  orderId: string;
  seq: number;
  bagCount: number;
  stage: BagStage;
  heldFrom: BagStage | null;
  binCode: string | null;
  operatorId: string | null;
  washCostCents: number;
  slaDueAt: string;
  pickupAt: string;
  customerInitials: string;
  orderShortCode: string;
  careFlags: CareFlags;
}

export interface CostLine {
  kind: "water" | "energy" | "detergent" | "labor" | "rewash" | "adjustment";
  cents: number;
  note: string;
}

export interface TransitionOk {
  ok: true;
  from: BagStage;
  to: BagStage;
  heldFrom: BagStage | null;
  binCode: string | null;
}

export interface TransitionErr {
  ok: false;
  reason: string;
}

export type TransitionResult = TransitionOk | TransitionErr;
