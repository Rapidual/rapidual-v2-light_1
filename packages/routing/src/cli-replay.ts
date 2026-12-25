import { replayOcPilot } from "./replay.ts";

const report = replayOcPilot();
console.log(JSON.stringify(report, null, 2));
