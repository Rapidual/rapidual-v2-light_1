import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "../../..");
const read = (dir: string, ends: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
  e.isDirectory() ? (e.name === "node_modules" ? [] : read(join(dir, e.name), ends)) : ends.test(e.name) ? [readFileSync(join(dir, e.name), "utf8")] : []));

const source = ["apps/consumer/app", "apps/consumer/src", "packages/ui/src"].flatMap((d) => read(join(root, d), /(?<!\.test)\.tsx?$/)).join("\n");
/** `mode-${m.mode}` in the code matches "mode-driver" in a flow. */
const patterns = [...source.matchAll(/`([\w-]*\$\{[^`]*)`/g)].map((m) => m[1]!.split(/\$\{[^}]*\}/).map((s) => s.replace(/[^\w-]/g, "\\$&")))
  .filter((parts) => parts.join("").length > 2).map((parts) => new RegExp(`^${parts.join("[\\w-]+")}$`));

/** The `ui` job plays most of these. This catches a wrong id in the rest, and in seconds. */
it("every id in the Maestro flows is still in the app", () => {
  const flows = read(join(root, "maestro"), /\.yaml$/);
  expect(flows.length).toBeGreaterThan(6);
  const ids = [...new Set(flows.join("\n").match(/(?<=id: ")[^"]+/g) ?? [])].map((id) => id.replace(/\$\{\w+\}/, "x1"));
  // A stepper named "x" makes its own buttons, "x-less" and "x-more".
  const known = (id: string) => source.includes(`"${id}"`) || patterns.some((p) => p.test(id))
    // A row of choices named "x" makes "x-choice".
    || source.includes(`testID="${id.replace(/-[a-z_]+$/, "")}" options={`);
  expect(ids.filter((id) => !known(id) && !known(id.replace(/-(less|more)$/, "")))).toEqual([]);
});
