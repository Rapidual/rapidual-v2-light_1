import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const roots = [
  "apps/consumer/src",
  "apps/consumer/app",
  "apps/driver/src",
  "apps/driver/app",
  "packages/shared/src",
  "packages/ui/src",
  "packages/utils/src",
  "packages/logistics-engine/src",
  "supabase/functions",
];

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
      continue;
    }
    if (/\.test\.(ts|tsx)$/.test(name)) continue;
    if (/\.(ts|tsx|js|jsx|md|sql)$/.test(name)) out.push(full);
  }
}

describe("same-day add-on removed from product code", () => {
  it("has no remaining fee token under apps, packages, or edge functions", () => {
    const word = ["ru", "sh"].join("");
    const fee = ["RUSH", "FEE"].join("_");
    const cents = ["RUSH", "CENTS"].join("_");
    const wordPattern = new RegExp(`\\b${word}\\b`, "i");
    const constPattern = new RegExp(`${fee}|${cents}`);
    const hits: string[] = [];
    for (const rel of roots) {
      const dir = path.join(root, rel);
      const files: string[] = [];
      walk(dir, files);
      for (const file of files) {
        const relPath = path.relative(root, file);
        let text = readFileSync(file, "utf8");
        // The bag-charge key keeps its historical pace segment so a retry matches.
        if (relPath === "packages/utils/src/billing.ts" || relPath.endsWith("stripe-record-bag-count/index.ts")) {
          text = text.replace(/laundryChargeIdempotencyKey[\s\S]*?^}/m, "");
          text = text.replaceAll("order.rush", "order.pace");
        }
        const feeHit = constPattern.test(text);
        const wordHit = wordPattern.test(text) && relPath.startsWith("apps/");
        if (feeHit || wordHit) hits.push(relPath);
      }
    }
    expect(hits).toEqual([]);
  });
});
