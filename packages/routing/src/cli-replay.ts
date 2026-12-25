import { dailyReplayReport } from "./replay.ts";

const report = dailyReplayReport({ serviceDate: "2026-12-28", hostedStops: [] });
console.log(JSON.stringify(report, null, 2));
