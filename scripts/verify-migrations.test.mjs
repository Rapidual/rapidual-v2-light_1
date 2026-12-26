import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { sqlSanity, verifyMigrations } from "./verify-migrations.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const temps = [];

function fixture(files, retired = "") {
  const dir = mkdtempSync(join(tmpdir(), "migs-"));
  temps.push(dir);
  const mig = join(dir, "migrations");
  mkdirSync(mig);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(mig, name), body);
  const retiredPath = join(dir, "retired.txt");
  writeFileSync(retiredPath, retired);
  return { dir: mig, retiredPath };
}

after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const okSql = "create table public.t (id int);\n";

describe("sqlSanity", () => {
  it("accepts a simple statement", () => {
    assert.deepEqual(sqlSanity(okSql, "0001_ok.sql"), []);
  });

  it("flags unclosed strings, comments, dollars, and parentheses", () => {
    assert.ok(sqlSanity("select 'oops", "a.sql").some((line) => line.includes("unclosed string")));
    assert.ok(sqlSanity("/* nope", "a.sql").some((line) => line.includes("unclosed block")));
    assert.ok(sqlSanity("do $$ begin", "a.sql").some((line) => line.includes("unclosed dollar")));
    assert.ok(sqlSanity("select (1;", "a.sql").some((line) => line.includes("parenthesis")));
  });

  it("flags merge markers and empty files", () => {
    assert.ok(sqlSanity("<<<<<<< HEAD\n", "a.sql").some((line) => line.includes("merge")));
    assert.ok(sqlSanity("   \n", "a.sql").some((line) => line.includes("empty")));
  });
});

describe("verifyMigrations", () => {
  it("passes a monotonic catalog and lists pending files above 0070", () => {
    const { dir, retiredPath } = fixture({
      "0070_store_ratings.sql": okSql,
      "0071_routing_engine.sql": okSql,
      "0072_eta.sql": okSql,
    }, "0079\n");
    const result = verifyMigrations({ dir, retiredPath, above: 70 });
    assert.equal(result.ok, true);
    assert.deepEqual(result.pending, ["0071_routing_engine.sql", "0072_eta.sql"]);
    assert.equal(result.latest, "0072_eta.sql");
  });

  it("fails duplicate prefixes", () => {
    const { dir, retiredPath } = fixture({
      "0071_one.sql": okSql,
      "0071_two.sql": okSql,
    });
    const result = verifyMigrations({ dir, retiredPath, above: 70 });
    assert.equal(result.ok, false);
    assert.ok(result.checks.some((c) => c.id === "migrations.duplicate" && c.status === "fail"));
  });

  it("fails a bad file name", () => {
    const { dir, retiredPath } = fixture({
      "71_bad.sql": okSql,
    });
    const result = verifyMigrations({ dir, retiredPath });
    assert.equal(result.ok, false);
    assert.ok(result.checks.some((c) => c.id === "migrations.name"));
  });

  it("warns on an unretired gap and stays ok", () => {
    const { dir, retiredPath } = fixture({
      "0070_a.sql": okSql,
      "0072_b.sql": okSql,
    });
    const result = verifyMigrations({ dir, retiredPath, above: 70 });
    assert.equal(result.ok, true);
    assert.ok(result.checks.some((c) => c.id === "migrations.gaps" && c.status === "warn"));
  });

  it("does not warn when the gap is retired", () => {
    const { dir, retiredPath } = fixture({
      "0070_a.sql": okSql,
      "0072_b.sql": okSql,
    }, "0071  # retired\n");
    const result = verifyMigrations({ dir, retiredPath, above: 70 });
    assert.equal(result.ok, true);
    assert.ok(result.checks.some((c) => c.id === "migrations.gaps" && c.status === "pass"));
  });

  it("warns when a gap is reserved for another change", () => {
    const { dir, retiredPath } = fixture({
      "0070_a.sql": okSql,
      "0072_b.sql": okSql,
    });
    const reservedPath = join(dir, "..", "reserved.txt");
    writeFileSync(reservedPath, "0071  # held\n");
    const result = verifyMigrations({ dir, retiredPath, reservedPath, above: 70 });
    assert.equal(result.ok, true);
    assert.ok(result.checks.some((c) => c.id === "migrations.gaps" && c.status === "warn" && c.detail.includes("0071")));
  });
});

describe("verify-migrations CLI", () => {
  it("prints JSON for the real checkout and exits 0", () => {
    const run = spawnSync(process.execPath, [join(HERE, "verify-migrations.mjs"), "--json"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const body = JSON.parse(run.stdout);
    assert.equal(body.ok, true);
    assert.ok(body.pending.some((name) => name.startsWith("0071_")));
    assert.ok(body.pending.at(-1).startsWith("0106_") || body.latest.startsWith("0106_"));
    assert.ok(!run.stdout.includes("sk_live_"));
  });
});
