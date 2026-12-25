import { render } from "@testing-library/react-native";
import { ListRow, Text, ThemeProvider } from "@rapidual/ui";
import { wordFit } from "../../../packages/ui/src/Text";
import { RetailLinkCard } from "@/components/retail/RetailLinkCard";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));

let mockScale = 1;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => ({ width: 393, height: 852, scale: 3, fontScale: mockScale }) }));
const at = (fontScale: number) => { mockScale = fontScale; };

describe("how far a word can grow", () => {
  it("stops where the longest word still fits the phone", () => {
    const size = 17 * wordFit("Notifications", 17, false, 393);
    expect(size * "Notifications".length * 0.55).toBeLessThan(393 - 76);
    expect(size).toBeGreaterThan(34);
    expect(wordFit("thomas@rapidual.com", 17, false, 393)).toBeLessThan(wordFit("Notifications", 17, false, 393));
  });
  it("leaves short words alone, and never drops below a third larger", () => {
    expect(wordFit("Order now", 17, true, 393)).toBe(Infinity);
    expect(wordFit("a".repeat(80), 17, false, 393)).toBe(1.33);
  });
  it("counts the words, not the sentence", () => {
    expect(wordFit("We don't use your GPS location at all", 17, false, 393)).toBe(wordFit("location", 17, false, 393));
  });
});

const growth = async (scale: number, text: string) => {
  at(scale);
  const view = await render(<ThemeProvider scheme="light"><Text testID="t">{text}</Text></ThemeProvider>);
  return view.getByTestId("t").props.maxFontSizeMultiplier as number;
};

it("changes nothing at ordinary sizes", async () => {
  expect(await growth(1, "Notifications")).toBe(await growth(1, "Hi"));
  expect(await growth(3.5, "Notifications")).toBeLessThan(await growth(3.5, "Hi"));
});

it("shows whole store names, one to a row", async () => {
  at(3.5);
  const view = await render(<ThemeProvider scheme="light"><RetailLinkCard onSeeAll={jest.fn()} onOpenStore={jest.fn()} onOpenMarketplace={jest.fn()} /></ThemeProvider>);
  expect(view.getByText("The Home Depot")).toBeOnTheScreen();
  expect(view.getAllByText("Coming soon").length).toBeGreaterThan(0);
  expect(view.queryByTestId("wordmark-walmart")).toBeNull();
});

it("gives a row's words the icon's space", async () => {
  at(3.5);
  const large = await render(<ThemeProvider scheme="light"><ListRow title="Notifications" icon={<Text testID="icon">x</Text>} /></ThemeProvider>);
  expect(large.queryByTestId("icon")).toBeNull();
  at(1);
  const normal = await render(<ThemeProvider scheme="light"><ListRow title="Notifications" icon={<Text testID="icon">x</Text>} /></ThemeProvider>);
  expect(normal.getByTestId("icon", { includeHiddenElements: true })).toBeTruthy();
});
