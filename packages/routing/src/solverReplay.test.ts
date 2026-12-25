import { describe, expect, it } from "vitest";
import { ocDemandDay, ocDemandDays } from "./fixtures/ocDemandDays.ts";
import {
  BASELINE_SOLVER_CONFIG,
  CANDIDATE_SOLVER_CONFIGS,
  compareSolverReplay,
  evaluateSolverGates,
  replaySolverDay,
  routingSolverReplayEnabled,
  SOLVER_CONFIGS,
  SOLVER_REPLAY_GATES,
} from "./solverReplay.ts";

describe("solver replay switch", () => {
  it("stays off unless the setting is true", () => {
    expect(routingSolverReplayEnabled(undefined)).toBe(false);
    expect(routingSolverReplayEnabled({ enabled: false })).toBe(false);
    expect(routingSolverReplayEnabled({ enabled: true })).toBe(true);
  });
});

describe("shadow-mode solver replay", () => {
  it("replays four OC demand days against naive, optimize, and dispatch candidates", () => {
    const report = compareSolverReplay();
    expect(report.persisted).toBe(false);
    expect(report.offers_created).toBe(false);
    expect(report.assignments_written).toBe(false);
    expect(report.fixture).toBe(true);
    expect(report.enabled).toBe(false);
    expect(report.baselineConfig).toBe(BASELINE_SOLVER_CONFIG);
    expect(report.candidateConfigs).toEqual(CANDIDATE_SOLVER_CONFIGS);
    expect(ocDemandDays()).toHaveLength(4);
    expect(report.days).toHaveLength(16);
    expect(report.comparisons).toHaveLength(8);
  });

  it("keeps the OC pilot optimize KPIs on the recorded fixture numbers", () => {
    const day = ocDemandDay("oc-pilot-day")!;
    const optimized = replaySolverDay({ day, config: SOLVER_CONFIGS.optimize });
    const naive = replaySolverDay({ day, config: SOLVER_CONFIGS.naive });
    expect(optimized.kpis.miles).toBe(124.86);
    expect(optimized.kpis.onTimePct).toBe(100);
    expect(optimized.kpis.milesPerOrder).toBe(5.95);
    expect(naive.kpis.miles).toBe(211.12);
    expect(naive.kpis.onTimePct).toBe(35.7);
    expect(optimized.kpis.co2SavedKg).toBeGreaterThan(30);
    expect(optimized.kpis.prop22NetMarginCents).toBeGreaterThan(naive.kpis.prop22NetMarginCents ?? 0);
  });

  it("reports KPI diffs for each candidate against the production optimize baseline", () => {
    const report = compareSolverReplay();
    const pilot = report.comparisons.find((row) => row.dayId === "oc-pilot-day" && row.candidate.config.id === "dispatch-2");
    expect(pilot).toBeTruthy();
    expect(pilot?.diff.onTimePct).toBe(0);
    expect(pilot?.candidate.kpis.onTimePct).toBe(100);
    expect(pilot?.baseline.kpis.milesPerOrder).toBe(5.95);
    expect(typeof pilot?.diff.prop22NetMarginCents).toBe("number");
    expect(typeof pilot?.diff.co2SavedKg).toBe("number");
  });

  it("passes the CI regression gates on the current production solver", () => {
    const report = compareSolverReplay();
    expect(report.gates.length).toBe(SOLVER_REPLAY_GATES.length * 5);
    expect(report.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("fails a gate when on-time percent drops below the floor", () => {
    const report = compareSolverReplay();
    const broken = report.days.map((row) => {
      if (row.dayId !== "oc-pilot-day" || row.config.id !== "optimize") return row;
      return { ...row, kpis: { ...row.kpis, onTimePct: 80 } };
    });
    const gates = evaluateSolverGates(broken);
    expect(gates.find((gate) => gate.id === "oc-pilot-day:optimize:onTimePct")?.passed).toBe(false);
  });
});
