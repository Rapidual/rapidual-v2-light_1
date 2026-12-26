import { capacityRouteBenchmark } from "./capacityRoute.ts";
import { coRouteBenchmark } from "./coRoute.ts";
import { planNewportDec31 } from "./newport.ts";
import { dailyReplayReport, replayNewportDec31 } from "./replay.ts";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

const fixture = argValue("--fixture") ?? "oc-pilot-day";

if (fixture === "newport-dec-31") {
  console.log(JSON.stringify({
    ...planNewportDec31(),
    replay: replayNewportDec31(),
  }, null, 2));
} else if (fixture === "oc-pilot-day") {
  const report = dailyReplayReport({ serviceDate: "2026-12-28", hostedStops: [] });
  console.log(JSON.stringify(report, null, 2));
} else if (fixture === "coroute-day") {
  const { plan: _plan, ...report } = coRouteBenchmark();
  console.log(JSON.stringify(report, null, 2));
} else if (fixture === "capacity-day") {
  const { plan: _plan, ...report } = capacityRouteBenchmark();
  console.log(JSON.stringify(report, null, 2));
} else {
  console.error(JSON.stringify({ error: "unknown fixture", fixture, known: ["oc-pilot-day", "newport-dec-31", "coroute-day", "capacity-day"] }));
  process.exit(1);
}
