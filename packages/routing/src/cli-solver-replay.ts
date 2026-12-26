import { compareSolverReplay } from "./solverReplay.ts";

const report = compareSolverReplay();
console.log(JSON.stringify({
  passed: report.passed,
  baselineConfig: report.baselineConfig,
  candidateConfigs: report.candidateConfigs,
  gates: report.gates,
  comparisons: report.comparisons.map((row) => ({
    dayId: row.dayId,
    candidate: row.candidate.config.id,
    baseline: row.baseline.kpis,
    candidateKpis: row.candidate.kpis,
    diff: row.diff,
  })),
  optimize: report.days.filter((row) => row.config.id === "optimize").map((row) => ({
    dayId: row.dayId,
    kpis: row.kpis,
  })),
}, null, 2));
if (!report.passed) process.exit(1);
