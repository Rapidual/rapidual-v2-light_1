import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EDGE_BACK } from "@/lib/swipeBack";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : []));

it("goes back only from the screen's edge, in every stack", () => {
  expect(EDGE_BACK.fullScreenGestureEnabled).toBe(false);
  const stacks = ["../app", "../src"].flatMap((d) => files(join(__dirname, d))).filter((f) => /<Stack(\s|>)/.test(readFileSync(f, "utf8")));
  expect(stacks.length).toBeGreaterThanOrEqual(4);
  expect(stacks.filter((f) => !/<Stack\s+screenOptions=\{\{\s*\.\.\.EDGE_BACK,/.test(readFileSync(f, "utf8")))).toEqual([]);
});
