import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { startMapbox } from "@/lib/mapbox";

it("turns Mapbox's own reports off before it gets our key", () => {
  const said: string[] = [];
  startMapbox({
    setTelemetryEnabled: (on: boolean) => { said.push(`reports ${String(on)}`); },
    setAccessToken: () => { said.push("key"); return Promise.reject(new Error("offline")); },
  } as never);
  expect(said).toEqual(["reports false", "key"]);
});

it("is the only way a map starts", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []; });
  const maps = [...files(join(__dirname, "../src")), ...files(join(__dirname, "../app"))].filter((f) => /import Mapbox\b.* from "@rnmapbox\/maps"/.test(readFileSync(f, "utf8")) && !f.endsWith("lib/mapbox.ts"));
  expect(maps.length).toBeGreaterThan(4);
  for (const f of maps) expect(readFileSync(f, "utf8")).toMatch(/startMapbox\(Mapbox\)/);
  expect([...files(join(__dirname, "../src")), ...files(join(__dirname, "../app"))].filter((f) => readFileSync(f, "utf8").includes("setAccessToken(")).map((f) => f.split("/").pop())).toEqual(["mapbox.ts"]);
});
