import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { tipFailureCopy } from "@rapidual/utils";
import { VERIFY_COPY } from "../src/lib/verifyCardMachine";

const NO_CHARGE = /\b(not (been )?charged|n't (been )?charged|nothing (else )?was charged)\b/i;

it("makes no claim about the card when a request gets no answer", () => {
  expect(tipFailureCopy("network").message).not.toMatch(NO_CHARGE);
  expect(VERIFY_COPY.network).not.toMatch(NO_CHARGE);
});

it("says a card was not charged only where the server said so", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const root = join(__dirname, "..");
  // Staff screens show tip status from driver_earnings, and shift.test.tsx covers the bag count.
  const claims = [...files(join(root, "src")), ...files(join(root, "app"))].filter((path) => !path.includes("/staff/")).flatMap((path) =>
    readFileSync(path, "utf8").split("\n")
      .filter((line) => NO_CHARGE.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line))
      .map((line) => `${path.slice(root.length + 1)}: ${line.trim().replace(/<[^>]*>/g, "")}`));
  expect(claims.map((claim) => claim.replace(/ = ".*/, "")).sort()).toEqual([
    // The receipt reads counted_at and payment_status from the server first.
    "app/receipt/[id].tsx: Not charged yet",
    // Our server refused the checkout in a reply the app read (unconfirmed-charge-copy.test.ts).
    "src/lib/cartCharge.ts: const ROUTE_INVALID",
    "src/lib/cartCharge.ts: const SERVER_DECLINED",
    "src/lib/cartCharge.ts: const SERVER_OFF",
  ]);
});
