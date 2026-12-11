import { readFileSync } from "fs";
import { join } from "path";

describe("wallet store card source", () => {
  it("does not import fixture or mock cards", () => {
    const source = readFileSync(join(__dirname, "../src/store/wallet.ts"), "utf8");
    expect(source).not.toMatch(/test-fixtures|sample-cards|SAMPLE_CARDS|\bMOCK\b/);
  });
});
