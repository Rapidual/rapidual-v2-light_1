import { Text } from "react-native";
import { render } from "@testing-library/react-native";
import { EtaText, PriceText, PRICE_ETA_MAX_FONT_SIZE, Text as UiText } from "@rapidual/ui";

describe("price and ETA type cap", () => {
  it("caps price and ETA text at 2 and lets body text triple, as iOS does", async () => {
    const view = await render(
      <Text>
        <PriceText>$18.00</PriceText>
        <EtaText>Tue, Dec 15 · 8–11 AM</EtaText>
        <UiText>Book pickup</UiText>
      </Text>,
    );
    expect(view.getByText("$18.00").props.maxFontSizeMultiplier).toBe(PRICE_ETA_MAX_FONT_SIZE);
    expect(view.getByText("$18.00").props.maxFontSizeMultiplier).toBe(2);
    expect(view.getByText("Tue, Dec 15 · 8–11 AM").props.maxFontSizeMultiplier).toBe(2);
    expect(view.getByText("Book pickup").props.maxFontSizeMultiplier).toBeGreaterThan(3);
  });
});
