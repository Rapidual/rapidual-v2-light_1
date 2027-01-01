import { runRoutingPreflight } from "./preflight.ts";

function argFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

const live = argFlag("--live");
const token = process.env.MAPBOX_SERVER_TOKEN?.trim() || null;
const switchValue = process.env.ROUTING_MAPBOX_FALLBACK ?? null;

const report = await runRoutingPreflight({
  switchValue,
  token,
  live,
});

console.log(JSON.stringify(report, null, 2));
if (!report.ready) process.exit(1);
