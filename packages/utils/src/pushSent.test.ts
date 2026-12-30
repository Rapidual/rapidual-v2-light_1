import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { resolveNotificationUrl } from "./index.ts";

const ID = "0a000001-0000-4000-8000-000000000001";
/** A link the server sends that the app won't open is a tap that does nothing. */
it("every link a notification carries opens a screen", () => {
  const dir = new URL("../../../supabase/migrations/", import.meta.url);
  const sent = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql"))) {
    const sql = readFileSync(new URL(f, dir), "utf8");
    for (const call of sql.split(/private\.tell(?:_all)?\s*\(/).slice(1)) for (const m of call.slice(0, 700).split(/;\n/)[0]!.matchAll(/'(\/[a-z][a-z/-]*)'(\s*\|\|)?/g)) sent.add(m[1]! + (m[2] ? ID : ""));
  }
  expect(sent.size).toBeGreaterThan(8);
  expect([...sent].filter((url) => resolveNotificationUrl(url) === null)).toEqual([]);
});
