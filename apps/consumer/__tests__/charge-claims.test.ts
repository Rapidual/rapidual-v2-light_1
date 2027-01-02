import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { tipFailureCopy } from "@rapidual/utils";
import { VERIFY_COPY } from "../src/lib/verifyCardMachine";

const NO_CHARGE = /(\bnot |n't )(been )?charged\b|\bnothing (else )?was charged\b/i;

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
  const byFile: Record<string, number> = {};
  for (const claim of claims) { const file = claim.split(": ")[0]!; byFile[file] = (byFile[file] ?? 0) + 1; }
  expect(byFile).toEqual({
    // The receipt reads counted_at and payment_status from the server first.
    "app/receipt/[id].tsx": 1,
    // Their only bag is missing, and the server says nothing was paid when it was reported (0147). It can't be counted until it's found.
    "src/components/track/MissingBagNote.tsx": 1,
    // Shown for a store order the server says is canceled. Only a confirmed one is ever charged (0064).
    "app/shop/order/[id].tsx": 1,
    // Pickups the server says ended without a driver or a fee (0055, 0058), and what an admin is about to do to one.
    "src/components/onDemand/copy.ts": 3,
    "app/(admin)/on-demand.tsx": 1,
    // The server refused a refund because nothing had been taken yet (0064, hint "unpaid").
    "src/partner/admin.ts": 1,
  });
});
