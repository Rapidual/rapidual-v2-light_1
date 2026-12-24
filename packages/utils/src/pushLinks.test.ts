import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { resolveNotificationUrl } from "./pushRoutes.ts";

/** Every link the database puts in a notification has to open something, or the tap does nothing. */
it("every notification link in the migrations opens a screen", () => {
  const dir = join(__dirname, "../../../supabase/migrations");
  const uuid = "a1111111-1111-4111-8111-111111111111";
  const links = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(join(dir, file), "utf8");
    // The url argument of a send: '/path', or '/path/' || an id. Comments and storage paths don't look like this.
    for (const m of sql.matchAll(/'(\/[a-z][a-z-]*(?:\/[a-z-]+)*)(\/)?'(\s*\|\|)?/g)) {
      const near = sql.slice(Math.max(0, m.index - 500), m.index);
      if (/push|tell|notif|count_answer/i.test(near) && !/http|regexp|like|split_part/i.test(sql.slice(Math.max(0, m.index - 60), m.index))) links.add(m[2] ? `${m[1]}/${uuid}` : m[1]!);
    }
  }
  expect(links.size).toBeGreaterThan(6);
  expect([...links].filter((link) => resolveNotificationUrl(link) === null)).toEqual([]);
});
