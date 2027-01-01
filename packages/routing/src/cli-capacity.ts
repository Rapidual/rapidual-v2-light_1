import { simulateOcPilotVolume } from "./capacity.ts";

const report = simulateOcPilotVolume();
console.log(JSON.stringify(report, null, 2));
