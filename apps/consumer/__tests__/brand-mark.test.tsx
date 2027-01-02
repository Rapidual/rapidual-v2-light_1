import { render } from "@testing-library/react-native";
import { BRAND_GOLD, BRAND_NAVY, BrandLockup, BrandMark } from "@/components/BrandMark";

describe("the Rapidual mark", () => {
  it("is named for VoiceOver, with or without the wordmark", async () => {
    const mark = await render(<BrandMark />);
    expect(mark.getByLabelText("Rapidual")).toBeOnTheScreen();
    const lockup = await render(<BrandLockup />);
    expect(lockup.getByTestId("brand-lockup")).toBeOnTheScreen();
    expect(lockup.getByText("Rapidual")).toBeOnTheScreen();
  });

  it("uses the navy and gold brand colors", () => {
    expect(BRAND_NAVY).toBe("#0B2545");
    expect(BRAND_GOLD).toBe("#FFC61E");
  });
});
