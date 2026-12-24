import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sample people and orders belong in tests. Everything read here ships: the app,
 * the shared packages, the server functions, every migration, and the seed file.
 */
const root = join(__dirname, "../../..");
const files = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node_modules" ? [] : files(join(dir, e.name)))
      : /\.(tsx?|sql|json)$/.test(e.name) && !/(\.test\.|_test\.|\.deno\.|mutant)/.test(e.name) ? [join(dir, e.name)] : []);
const shipped = [
  ...["apps/consumer/app", "apps/consumer/src", "packages/shared/src", "packages/utils/src", "packages/ui/src", "packages/logistics-engine/src", "supabase/migrations", "supabase/functions"].flatMap(files),
  "supabase/seed.sql",
];
const lines = (find: (line: string) => boolean) =>
  shipped.flatMap((f) => readFileSync(join(root, f), "utf8").split("\n").flatMap((line, i) => (find(line) ? [`${relative(root, join(root, f))}:${i + 1}`] : [])));

describe("nothing invented can reach a customer", () => {
  it("no sample people, test emails, or reserved phone numbers", () => {
    // 555-01xx numbers are reserved for fiction. A field's placeholder may show one as a format.
    const sample = /casey customer|nora new|dana driver|wes washhq|jane doe|john doe|lorem ipsum|@(local|rapidual)\.test|@example\.(com|test)|\b555[-. ]?01\d\d\b/i;
    expect(lines((line) => sample.test(line) && !/placeholder/.test(line))).toEqual([]);
  });

  it("no migration or seed writes a person, an order, a stop, or a review by itself", () => {
    // Inside a function an insert is indented. One at the start of a line runs when the file is applied.
    const people = /^insert into (public\.|auth\.)?(users|profiles|addresses|orders|retail_orders|stops|bags|claims|ratings|notifications|driver_\w+|wardrobe_items|loyalty_ledger|referrals)\b/i;
    expect(lines((line) => people.test(line))).toEqual([]);
  });
});
