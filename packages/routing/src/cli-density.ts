import { ocDensityBenchmark } from "./density.ts";

const report = ocDensityBenchmark();
console.log(JSON.stringify(report, null, 2));
if (!report.baseline.feasible || !report.nudged.feasible) process.exit(1);
if (!(report.nudged.milesPerOrder < report.baseline.milesPerOrder)) process.exit(1);
if (!(report.nudged.marginPerStopCents > report.baseline.marginPerStopCents)) process.exit(1);
