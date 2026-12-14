import { useState } from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { quoteLaundryCharge } from "@rapidual/utils";
import { PromoCodeEntry, validPromo } from "@/components/PromoCodeEntry";
import { SavingsCard } from "@/components/SavingsPanel";

function Harness({ bags }: { bags: number }) {
  const [promo, setPromo] = useState<string | null>(null);
  const charge = quoteLaundryCharge(bags, false, promo);
  return (
    <SavingsCard
      bagCount={bags}
      orderTotal={charge.amountCents / 100}
      footer={<PromoCodeEntry applied={promo} discount={charge.discountCents / 100} onApply={setPromo} />}
    />
  );
}

describe("Add Promo Code under Real Order Price", () => {
  it("accepts only codes the server honors, in any case", () => {
    expect(validPromo(" welcome15 ")).toBe("WELCOME15");
    expect(validPromo("FREEDEL")).toBe("FREEDEL");
    expect(validPromo("WELCOME20")).toBeNull();
    expect(validPromo("")).toBeNull();
  });

  it("starts as a link and opens an input", async () => {
    const view = await render(<Harness bags={3} />);
    await fireEvent.press(view.getByText("Add Promo Code"));
    expect(view.getByLabelText("Promo code")).toBeOnTheScreen();
  });

  it("rejects an unknown code", async () => {
    const view = await render(<Harness bags={3} />);
    await fireEvent.press(view.getByText("Add Promo Code"));
    await fireEvent.changeText(view.getByLabelText("Promo code"), "FAKE50");
    await fireEvent.press(view.getByText("Apply"));
    expect(view.getByText("That code isn't valid.")).toBeOnTheScreen();
  });

  it("applies a percent code to the bag price and can be removed", async () => {
    const view = await render(<Harness bags={3} />);
    await fireEvent.press(view.getByText("Add Promo Code"));
    await fireEvent.changeText(view.getByLabelText("Promo code"), "rapid15");
    await fireEvent.press(view.getByText("Apply"));
    // 3 bags × $6.00 = $18.00; 15% = $2.70
    expect(view.getByText(/RAPID15 applied: 15% off your bags \(−\$2\.70\)/)).toBeOnTheScreen();
    await fireEvent.press(view.getByText("Remove"));
    expect(view.getByText("Add Promo Code")).toBeOnTheScreen();
  });

  it("applies the $5 credit", async () => {
    const view = await render(<Harness bags={2} />);
    await fireEvent.press(view.getByText("Add Promo Code"));
    await fireEvent.changeText(view.getByLabelText("Promo code"), "FREEDEL");
    await fireEvent.press(view.getByText("Apply"));
    expect(view.getByText(/FREEDEL applied: \$5\.00 off your bags \(−\$5\.00\)/)).toBeOnTheScreen();
  });
});
