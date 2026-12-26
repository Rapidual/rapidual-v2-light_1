import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadAll } from "js-yaml";
import { REQUIRED_FLOWS } from "../scripts/preflight-invariants.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, ".maestro");

describe("TestFlight Maestro flows", () => {
  it("ships every required consumer and driver flow", () => {
    const names = readdirSync(DIR);
    for (const flow of REQUIRED_FLOWS) assert.ok(names.includes(flow), flow);
    assert.ok(names.includes("README.md"));
  });

  it("parses as Maestro YAML with the consumer app id", () => {
    const files = readdirSync(DIR, { recursive: true }).map(String).filter((name) => name.endsWith(".yaml") && name !== "config.yaml");
    assert.ok(files.length >= REQUIRED_FLOWS.length);
    for (const name of files) {
      const docs = loadAll(readFileSync(join(DIR, name), "utf8"));
      assert.ok(docs.length >= 2, name);
      assert.equal(docs[0].appId, "com.rapidual.consumer", name);
      assert.ok(Array.isArray(docs[1]), name);
    }
  });

  it("README names environment variables and never values", () => {
    const readme = readFileSync(join(DIR, "README.md"), "utf8");
    for (const name of [
      "MAESTRO_CUSTOMER_EMAIL",
      "MAESTRO_CUSTOMER_PASSWORD",
      "MAESTRO_DRIVER_EMAIL",
      "MAESTRO_DRIVER_PASSWORD",
      "MAESTRO_WASHHQ_EMAIL",
      "MAESTRO_BAG_TAG_1",
      "MAESTRO_PROMO_CODE",
      "MAESTRO_IN_AREA_ADDRESS",
      "MAESTRO_DEVICE_UDID",
    ]) {
      assert.ok(readme.includes(name), name);
    }
    assert.equal(readme.includes("sk_"), false);
    assert.match(readme, /maestro test --device/);
    assert.match(readme, /expo run:ios/);
  });
});
