import { render } from "@testing-library/react-native";
import { BAG_TAG_EXAMPLE, cleanBagTag } from "@rapidual/shared";
import { Button, palette } from "@rapidual/ui";
import { tabBarHeight } from "@/components/AppTabs";
import { labelOfPrefs } from "@/staff/lib/prefs";

describe("the tab bar", () => {
  // The library pads each tab by 5 and boxes the icon in 28. The label's line is 16, and grows.
  const needs = (scale: number) => 5 + 28 + 16 * scale + 5;
  it("fits the icon and the whole label above the home bar, on every phone and at every text size", () => {
    for (const inset of [0, 34]) {
      for (const scale of [0.82, 1, 1.35, 3.57]) {
        const room = tabBarHeight(scale, inset) - inset - 1; // the top hairline
        expect(room).toBeGreaterThanOrEqual(needs(Math.min(Math.max(scale, 1), 1.5)));
      }
    }
    expect(tabBarHeight(3.57, 34)).toBe(tabBarHeight(1.5, 34));
  });

  it("still fits five labels, including Driver, at the largest text", () => {
    for (const inset of [0, 34]) {
      for (const scale of [1, 1.35, 3.57]) {
        const room = tabBarHeight(scale, inset, 5) - inset - 1;
        expect(room).toBeGreaterThanOrEqual(5 + 28 + 16 * Math.min(Math.max(scale, 1), 1.25) + 5);
      }
    }
    expect(tabBarHeight(3.57, 34, 5)).toBe(tabBarHeight(1.25, 34, 5));
  });
});

describe("wash preferences on a stop", () => {
  it("says only what the customer chose", () => {
    expect(labelOfPrefs({})).toEqual([]);
    expect(labelOfPrefs({ detergent: "scent_free", waterTemp: "cold", fold: "standard", starchShirts: true, separateDelicates: false }))
      .toEqual(["Scent-free detergent", "Cold water", "Standard fold", "Starch shirts"]);
  });
});

describe("bag tags", () => {
  it("shows a tag in the server's own format, and reads one however it was typed", () => {
    expect(BAG_TAG_EXAMPLE).toMatch(/^RPL-[2-9A-HJKMNP-Z]{8}-B\d+$/);
    for (const typed of ["rpl-7kq4wmxr-b1", " RPL 7KQ4WMXR B1 ", "RPL–7KQ4WMXR—B1"]) expect(cleanBagTag(typed)).toBe(BAG_TAG_EXAMPLE);
  });
});

/** WCAG contrast of two hex colors. */
const contrast = (a: string, b: string) => {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

it("a disabled button can still be read, in light and dark", async () => {
  for (const c of [palette.light, palette.dark]) expect(contrast(c.ink3, c.surface2)).toBeGreaterThanOrEqual(4.5);
  const view = await render(<Button title="Add bag" disabled testID="b" />);
  expect(view.getByTestId("b")).toHaveStyle({ backgroundColor: palette.light.surface2 });
  expect(view.getByText("Add bag")).toHaveStyle({ color: palette.light.ink3 });
});
