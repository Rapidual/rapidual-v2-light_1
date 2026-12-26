import { buildDispatchOverview } from "./dispatch.ts";
import { buildFlagControlPlane } from "./flags.ts";
import { buildSystemHealth } from "./health.ts";
import { assertNoSecrets } from "./redact.ts";
import { buildTriageQueue } from "./triage.ts";
import type { OpsSnapshot, SnapshotInput } from "./types.ts";

export function emptySnapshotInput(now = new Date()): SnapshotInput {
  return {
    now,
    orders: [],
    jobs: [],
    retailOrders: [],
    shopOrders: [],
    bags: [],
    shifts: [],
    locations: [],
    profiles: [],
    claims: [],
    alerts: [],
    settings: [],
    stripeEvents: [],
    migrationVersion: null,
    stripeSecretPrefix: "unset",
    functionReachability: [],
    deliveredAtByOrder: {},
  };
}

export function buildOpsSnapshot(input: SnapshotInput): OpsSnapshot {
  const snapshot: OpsSnapshot = {
    generatedAt: input.now.toISOString(),
    dispatch: buildDispatchOverview(input),
    triage: buildTriageQueue(input),
    flags: buildFlagControlPlane(input.settings, input.stripeSecretPrefix),
    health: buildSystemHealth({
      now: input.now,
      migrationVersion: input.migrationVersion,
      stripeEvents: input.stripeEvents,
      functionReachability: input.functionReachability,
      settingsReadable: true,
    }),
  };
  assertNoSecrets(snapshot, "ops snapshot");
  return snapshot;
}

export function formatOpsSnapshot(snapshot: OpsSnapshot): {
  liveOrders: number;
  slaBreach: number;
  openTriage: number;
  onDemandOpen: boolean;
  stripeMode: string;
  healthFails: number;
} {
  return {
    liveOrders: snapshot.dispatch.activeCount,
    slaBreach: snapshot.dispatch.slaBreach,
    openTriage: snapshot.triage.openCount,
    onDemandOpen: snapshot.dispatch.onDemand.open,
    stripeMode: snapshot.flags.stripeMode,
    healthFails: snapshot.health.checks.filter((check) => check.tone === "fail").length,
  };
}
