import { createHash } from "node:crypto";
import { brotliCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { NEEDED, NIGHT, REF, backCommands, checkDeployed, checkNight, checkSecrets, checkStripeKey, clean, compareRows, dbRef, openInConfig, packed, parseArgs, pgEnv, unpacked } from "./pilot-day.mjs";

const sha = (v) => createHash("sha256").update(v).digest("hex"), OLD = ["0001", "0069", "0070"];

describe("pilot-day", () => {
  it("reads its arguments, and won't guess", () => {
    expect(parseArgs(["before", "--app"])).toMatchObject({ act: "before", app: true });
    expect(parseArgs(["restore", "quote-laundry", "--yes", "abc"])).toMatchObject({ names: ["quote-laundry"], yes: "abc" });
    for (const bad of [["deploy"], ["save", "--app"], ["restore", "--yes"], ["after", "--dir"], ["after", "quote-laundry"]]) expect(() => parseArgs(bad)).toThrow();
  });
  it("starts only from 0070", () => {
    expect(checkNight(OLD, [...OLD, ...NIGHT]).status).toBe("ok");
    expect(checkNight(["0001", "0070"], [...OLD, ...NIGHT])).toMatchObject({ status: "fail", detail: expect.stringContaining("0069 isn't on") });
    expect(checkNight([...OLD, "0071"], [...OLD, ...NIGHT])).toMatchObject({ status: "fail", detail: expect.stringContaining("Stop") });
    expect(checkNight([...OLD, ...NIGHT], [...OLD, ...NIGHT]).detail).toContain("Run: after");
  });
  it("names a missing secret, and never needs its value", () => {
    const all = NEEDED.map((name) => ({ name, value: sha(name) }));
    expect(checkSecrets(all)[0].status).toBe("ok");
    expect(checkSecrets(all.slice(1))[0]).toMatchObject({ status: "fail", detail: expect.stringContaining(NEEDED[0]) });
  });
  it("proves the server's Stripe key is a test one", () => {
    const key = "sk_test_abcdefgh", have = [{ name: "STRIPE_SECRET_KEY", value: sha(key) }];
    expect(checkStripeKey(key, have).status).toBe("ok");
    expect(checkStripeKey("sk_live_abcdefgh", [{ name: "STRIPE_SECRET_KEY", value: sha("sk_live_abcdefgh") }]).status).toBe("fail");
    // You hold a test key, and the server has something else. That could be the live one.
    expect(checkStripeKey(key, [{ name: "STRIPE_SECRET_KEY", value: sha("sk_live_abcdefgh") }]).status).toBe("fail");
    expect(checkStripeKey("", have).status).toBe("skip");
    expect(JSON.stringify([checkStripeKey(key, have), checkStripeKey("sk_live_abcdefgh", have)])).not.toMatch(/abcdefgh/);
  });
  it("knows which project an address is for", () => {
    expect(dbRef(`postgresql://postgres:p@db.${REF}.supabase.co:5432/postgres`)).toBe(REF);
    expect(dbRef(`postgresql://postgres.${REF}:p@aws-0-us-west-1.pooler.supabase.com:6543/postgres`)).toBe(REF);
    expect(dbRef("postgresql://me:p@db.example.com/postgres")).toBeNull();
    expect(dbRef("nonsense")).toBeNull();
    expect(pgEnv("postgresql://a%40b:p%23w@h:6543/db?sslmode=require")).toEqual({ PGHOST: "h", PGPORT: "6543", PGUSER: "a@b", PGPASSWORD: "p#w", PGDATABASE: "db", PGSSLMODE: "require" });
  });
  it("hides keys, even in an error from somewhere else", () => {
    const said = clean("password hunter2!! at postgresql://u:hunter2!!@h/db sk_test_abc123 sbp_abcdef eyJhbGciOiJIUzI1.eyJpc3MiOiJzdXBh.c2lnbmF0dXJl", ["hunter2!!"]);
    expect(said).not.toMatch(/hunter2|abc123|abcdef|eyJ/);
  });
  it("takes a function's bundle squeezed or not, and nothing else", () => {
    const raw = Buffer.from("ESZIP2.3 some code"), squeezed = Buffer.concat([Buffer.from("EZBR"), brotliCompressSync(raw)]);
    expect(unpacked(packed(raw)).equals(raw)).toBe(true);
    expect(packed(squeezed)).toBe(squeezed);
    expect(packed(Buffer.from('{"message":"Unauthorized"}'))).toBeNull();
  });
  it("reads who may call each function from config.toml", () => {
    const toml = "[functions.a]\nverify_jwt = false\nimport_map = \"x\"\n\n[functions.b]\nimport_map = \"x\"\n[functions.c]\nverify_jwt = true\n[functions.d]\n# why\nverify_jwt = false\n[auth]\nverify_jwt = false\n";
    expect(openInConfig(toml)).toEqual(["a", "d"]);
    const up = (slug, verify_jwt, version = 2) => ({ slug, verify_jwt, version, status: "ACTIVE" });
    expect(checkDeployed({ names: ["a", "b"], open: ["a"], now: [up("a", false), up("b", true)] }).every((c) => c.status === "ok")).toBe(true);
    expect(checkDeployed({ names: ["a", "b"], open: ["a"], now: [up("a", false), up("b", false)] })[1].status).toBe("fail");
    expect(checkDeployed({ names: ["a", "b"], open: [], now: [up("a", true)] })[0].detail).toContain("Not there: b");
  });
  it("tells a lost or changed row from a new one", () => {
    const was = { "public.orders": { 1: "x", 2: "y" } };
    expect(compareRows(was, { "public.orders": { 1: "x", 2: "y", 3: "z" } })).toMatchObject({ status: "ok", detail: expect.stringContaining("1 new row since") });
    expect(compareRows(was, { "public.orders": { 1: "x" } }).detail).toContain("Gone: public.orders 2");
    expect(compareRows(was, { "public.orders": { 1: "x", 2: "Y" } }).detail).toContain("Changed: public.orders 2");
    expect(compareRows(was, {}).status).toBe("fail");
  });
  it("goes back newest first, only as far as it went, and never past what it knows", () => {
    expect(backCommands({ have: [...OLD, "0071", "0072"], dir: "/b", saved: true })).toContain("for v in 0072 0071;");
    expect(backCommands({ have: OLD, dir: "/b", saved: true })).toContain("Nothing to undo");
    const strange = backCommands({ have: [...OLD, ...NIGHT, "0096"], dir: "/b", saved: false });
    expect(strange).toContain("Stop. 0096"); expect(strange).not.toContain("undo()");
  });
});
