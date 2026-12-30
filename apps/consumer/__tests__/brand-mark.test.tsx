import { render } from "@testing-library/react-native";
import { BrandLockup, BrandMark } from "@/components/BrandMark";

describe("the Rapidual mark", () => {
  it("is named for VoiceOver, with or without the wordmark", async () => {
    const mark = await render(<BrandMark />);
    expect(mark.getByLabelText("Rapidual")).toBeOnTheScreen();
    const lockup = await render(<BrandLockup />);
    expect(lockup.getByTestId("brand-lockup")).toBeOnTheScreen();
    expect(lockup.getByText("Rapidual")).toBeOnTheScreen();
  });
});
