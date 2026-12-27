import type { BagStage, CareFlags, SlaBand } from "@rapidual/washhq-ops";

export interface StationBag {
  bagId: string;
  tagId: string;
  orderId: string;
  seq: number;
  bagCount: number;
  recorded: boolean;
  stage: BagStage;
  heldFrom: BagStage | null;
  binCode: string | null;
  operatorId: string | null;
  washCostCents: number;
  slaDueAt: string;
  pickupAt: string;
  rewashCount: number;
  customerInitials: string;
  orderShortCode: string;
  careFlags: CareFlags;
  sla: SlaBand;
}

export interface StationBin {
  code: string;
  label: string;
  capacity: number;
  active: boolean;
  occupied: number;
}

export interface QueueResponse {
  ok: true;
  bags: StationBag[];
  bins: StationBin[];
  alerts: StationBag[];
  costCents: number;
}
