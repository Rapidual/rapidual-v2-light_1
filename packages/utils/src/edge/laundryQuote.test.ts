import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LAUNDRY_PROMOS, MIN_CHARGE_CENTS, quoteLaundryCharge } from "../billing.ts";
import { planBagCharge } from "../charges.ts";
import { bagSubtotalCents } from "../ladder.ts";
import { PROMO_USED, answerPromo, laundryOffers, MAX_QUOTE_BAGS } from "./laundryQuote.ts";

const ROOT = resolve(__dirname, "../../../..");
const COUNTS = Array.from({ length: MAX_QUOTE_BAGS }, (_, i) => i + 1);

describe("the amount shown is the amount charged", () => {
  it.each([null, ...Object.keys(LAUNDRY_PROMOS), "CR500-ABC234", "CR2500-ABC234"])("promo %s, every bag count", (code) => {
    const answer = code ? answerPromo(code) : null;
    for (const bags of COUNTS) {
      // What the app shows: the server's row, or the plain ladder with no code.
      const row = answer?.ok ? answer.rows.find((r) => r.bags === bags) : undefined;
      const shown = row ? row.amountCents : bagSubtotalCents(bags);

      // What the charge asks Stripe for, with the code the app put on the order.
      const quote = quoteLaundryCharge(bags, row ? code : null);
      const plan = planBagCharge({
        orderId: "o1", bagCount: bags, amountCents: quote.amountCents, promoCode: quote.promoCode,
        paymentMethodId: "pm_1", rush: false, storedBagCount: null, paid: false, existing: null,
      } as Parameters<typeof planBagCharge>[0]);
      expect(plan.action).toBe("create");
      expect(quote.amountCents).toBe(shown);
      expect(Number.isInteger(shown)).toBe(true);
      expect(shown).toBeGreaterThanOrEqual(MIN_CHARGE_CENTS);
      if (row) expect(row.discountCents + row.amountCents).toBe(bagSubtotalCents(bags));
    }
  });

  it.each(["stripe-record-bag-count", "stripe-retry-laundry"])("%s charges the order's stored code, never a client amount", (name) => {
    const source = readFileSync(resolve(ROOT, `supabase/functions/${name}/index.ts`), "utf8");
    expect(source).toMatch(/quoteLaundryCharge\(count, (promoCode|\(order\.promo_code as string \| null\) \?\? null)\)/);
    expect(source).toMatch(/promo_code/);
    expect(source).not.toMatch(/body\.(amount|amountCents|discount|promoCode)/);
  });
});

describe("promo answers", () => {
  it("accepts any case and spacing, and refuses anything else the same way", () => {
    expect(answerPromo("  welcome15 ")).toMatchObject({ ok: true, code: "WELCOME15", label: "15% off your bags" });
    for (const bad of ["", "HALF_OFF", "toString", "__proto__", "constructor", null, 15, { code: "WELCOME15" }]) {
      expect(answerPromo(bad)).toEqual({ ok: false, code: "promo_invalid", message: "That code isn't valid." });
    }
  });

  it("the function and the database say the same thing about a used code", () => {
    const quote = readFileSync(resolve(ROOT, "supabase/functions/quote-laundry/index.ts"), "utf8");
    expect(quote).toMatch(/\.eq\("user_id", user\.id\)\.ilike\("promo_code", answer\.code\)/);
    expect(PROMO_USED).toEqual({ ok: false, code: "promo_used", message: "You already used that code." });
    // answer.code goes into ilike, so a code must never hold a wildcard.
    for (const code of Object.keys(LAUNDRY_PROMOS)) expect(code).toMatch(/^[A-Z0-9]+$/);
  });

  it("offers the welcome code only before the first order", () => {
    expect(laundryOffers(0)).toEqual([{ code: "WELCOME15", title: "Welcome offer", reason: "15% off your bags" }]);
    expect(laundryOffers(1)).toEqual([]);
  });
});

describe("promo codes stay on the server", () => {
  it("the package entry the apps import never reaches billing.ts", () => {
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const [, spec] of readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)) {
        walk(resolve(file, "..", spec!.endsWith(".ts") ? spec! : `${spec}.ts`));
      }
    };
    walk(resolve(__dirname, "../index.ts"));
    expect([...seen].some((f) => f.endsWith("/billing.ts"))).toBe(false);
    for (const file of seen) expect(readFileSync(file, "utf8")).not.toMatch(/WELCOME15|RAPID15|FREEDEL/);
  });
});

describe("credit from bringing a friend", () => {
  it("takes off what the code says, and never leaves less than a card can be charged", () => {
    expect(quoteLaundryCharge(2, " cr500-abc234 ")).toMatchObject({ discountCents: 500, amountCents: 800, promoCode: "CR500-ABC234" });
    expect(quoteLaundryCharge(1, "CR2500-ABC234")).toMatchObject({ discountCents: 700 - MIN_CHARGE_CENTS, amountCents: MIN_CHARGE_CENTS });
    expect(quoteLaundryCharge(0, "CR500-ABC234").amountCents).toBe(0);
    for (const code of ["CR99-ABC234", "CR9999-ABC234", "CR500-ABC", "XCR500-ABC234", "CR500ABC234"]) expect(quoteLaundryCharge(2, code), code).toMatchObject({ discountCents: 0, promoCode: null });
  });
  it("is offered first, and only when there is one", () => {
    expect(laundryOffers(3, ["CR500-ABC234", "nonsense"])).toEqual([{ code: "CR500-ABC234", title: "Your credit", reason: "$5.00 off your bags" }]);
    expect(laundryOffers(0, ["CR500-ABC234"]).map((o) => o.code)).toEqual(["CR500-ABC234", "WELCOME15"]);
    expect(laundryOffers(3)).toEqual([]);
  });
});
