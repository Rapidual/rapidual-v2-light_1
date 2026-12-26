import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : []));

it("never styles a button with a function, which an iPhone ignores", () => {
  // It works in a browser. On a phone the class-name library drops it, and the button has no color, size, or shape.
  const bad = ["../app", "../src", "../../../packages/ui/src"].flatMap((d) => files(join(__dirname, d))).filter((f) => /style=\{\s*\(?\s*(\(\s*\{|\(\s*(state|s)\b|pressed)[^}\n]*\)?\s*=>/.test(readFileSync(f, "utf8")));
  expect(bad).toEqual([]);
});
