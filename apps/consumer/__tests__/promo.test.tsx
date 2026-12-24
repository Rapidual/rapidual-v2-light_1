import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { bagSubtotalCents } from "@rapidual/utils";
import { PROMO_USED } from "../../../packages/utils/src/edge/laundryQuote";
import { PromoCodeEntry } from "@/components/PromoCodeEntry";
import { checkPromo, fetchOffers, pickupPrice, type AppliedPromo } from "@/lib/promo";
import { usePromo } from "@/store/promo";
import { servePromos } from "../test-support/promoServer";

async function applied(code: string): Promise<AppliedPromo> {
  const result = await checkPromo(code);
  if (result.status !== "applied") throw new Error(result.message);
  return result.promo;
}

describe("promo codes come from the server", () => {
  let invoke: jest.Mock;
  beforeEach(() => {
    usePromo.getState().reset();
    invoke = servePromos();
  });

  it("shows the server's discount for each bag count, and the ladder without a code", async () => {
    const promo = await applied("welcome15");
    expect(pickupPrice(3, promo)).toMatchObject({ subtotalCents: 1800, discountCents: 270, amountCents: 1530 });
    expect(pickupPrice(5, promo)).toMatchObject({ subtotalCents: 2500, discountCents: 375, amountCents: 2125 });
    expect(pickupPrice(3, null)).toMatchObject({ discountCents: 0, amountCents: 1800, promo: null });
    expect(pickupPrice(1, await applied("FREEDEL"))).toMatchObject({ discountCents: 500, amountCents: 200 });
  });

  it("never prices from a row that does not add up", async () => {
    invoke.mockResolvedValue({ data: { ok: true, code: "X", label: "x", rows: [{ bags: 1, discountCents: 100, amountCents: 100 }] }, error: null });
    expect(await checkPromo("X")).toMatchObject({ status: "unavailable" });
  });

  it("does not send a code that gives nothing at this bag count", async () => {
    const promo: AppliedPromo = { code: "BIG", label: "", rows: { 5: { discountCents: 100, amountCents: 2400 } } };
    expect(pickupPrice(2, promo)).toMatchObject({ amountCents: bagSubtotalCents(2), promo: null });
  });

  it("tells a bad code apart from a server it could not reach", async () => {
    expect(await checkPromo("NOTREAL")).toEqual({ status: "invalid", message: "That code isn't valid." });
    expect(await checkPromo("  ")).toEqual({ status: "invalid", message: "Enter a code." });
    invoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", context: { status: 404 } } });
    expect(await checkPromo("WELCOME15")).toMatchObject({ status: "unavailable" });
    expect(await fetchOffers()).toEqual([]);
  });

  it("says when this customer already used the code", async () => {
    invoke.mockResolvedValue({ data: PROMO_USED, error: null });
    expect(await checkPromo("WELCOME15")).toEqual({ status: "used", message: "You already used that code." });
    expect(await usePromo.getState().apply("WELCOME15")).toBe(false);
    expect(usePromo.getState()).toMatchObject({ promo: null, error: "You already used that code." });
  });

  it("lets only the newest check change the price", async () => {
    let first: (value: unknown) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((resolve) => { first = resolve; }));
    const slow = usePromo.getState().apply("RAPID15");
    usePromo.getState().clear();
    first({ data: { ok: true, code: "RAPID15", label: "15% off your bags", rows: [{ bags: 1, discountCents: 105, amountCents: 595 }] }, error: null });
    expect(await slow).toBe(false);
    expect(usePromo.getState().promo).toBeNull();
  });

  it("opens from a link, checks the code, and can be removed", async () => {
    function Entry() {
      const s = usePromo();
      const price = pickupPrice(3, s.promo);
      return <PromoCodeEntry applied={price.promo} discountCents={price.discountCents} checking={s.checking} error={s.error} onApply={s.apply} onClear={s.clear} />;
    }
    const view = await render(<Entry />);
    await fireEvent.press(view.getByText("Add Promo Code"));
    await fireEvent.changeText(view.getByLabelText("Promo code"), "nope");
    await fireEvent.press(view.getByText("Apply"));
    await waitFor(() => expect(view.getByText("That code isn't valid.")).toBeOnTheScreen());
    await fireEvent.changeText(view.getByLabelText("Promo code"), "rapid15");
    await fireEvent.press(view.getByText("Apply"));
    await waitFor(() => expect(view.getByText("RAPID15 applied: 15% off your bags (−$2.70)")).toBeOnTheScreen());
    await act(async () => { fireEvent.press(view.getByText("Remove")); });
    expect(view.queryByText(/applied/)).toBeNull();
  });
});
