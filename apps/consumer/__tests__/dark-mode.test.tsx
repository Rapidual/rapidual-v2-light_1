import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { render } from "@testing-library/react-native";
import { Button, palette, ThemeProvider } from "@rapidual/ui";
import { activeDeletionBody } from "@rapidual/utils";
import { BagQR } from "@/components/BagQR";
import { KIND_PAINT } from "@/staff/route/kinds";
import { useColors, type AppColors } from "@/theme/tokens";

jest.mock("react-native-qrcode-svg", () => ({ __esModule: true, default: (p: { color: string; backgroundColor: string }) => { const { Text } = jest.requireActual("react-native"); return <Text>{`${p.color} on ${p.backgroundColor}`}</Text>; } }));

const root = join(__dirname, "..");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) ? [p] : []; });

/** WCAG contrast of two hex colors. */
const contrast = (a: string, b: string) => {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

async function colorsIn(scheme: "light" | "dark"): Promise<AppColors> {
  let seen: AppColors | null = null;
  const Read = () => { seen = useColors(); return null; };
  await render(<ThemeProvider scheme={scheme}><Read /></ThemeProvider>);
  return seen!;
}

describe("customer and Drive screens follow the phone", () => {
  it("write no color by hand, except where it must not change", () => {
    const allowed: Record<string, string> = {
      "src/admin/BoardMap.tsx": "drawn on the admin map, which is always dark",
      "src/admin/MapboxBoardMap.tsx": "drawn on the admin map, which is always dark",
      "src/staff/components/map/MapboxManifestMap.tsx": "white rings around the map's dots",
      "src/staff/route/MapboxRouteMap.tsx": "a white ring around the driver's dot",
      "src/staff/route/kinds.tsx": "the marks for each kind of stop, once for light and once for dark",
      "app/(tabs)/index.tsx": "the service icons, each with a night version, and the referral card that is switched off",
      "src/components/BagQR.tsx": "a code has to be dark on white to scan",
      "src/components/SavingsPanel.tsx": "white on the green savings tile, and its note",
      "src/components/driver/DriverPhotos.tsx": "photos on black",
      "src/sameday/parts.tsx": "logos and product photos are made for white",
      "src/components/ScanCamera.tsx": "drawn on the camera's picture",
      "src/components/BrandMark.tsx": "the Rapidual mark, whose orange, blue, and navy stay the same in light and dark",
    };
    const found = new Set([...files(join(root, "app")), ...files(join(root, "src"))]
      .filter((p) => !/\/\((washhq|admin)\)\//.test(p) && /#[0-9A-Fa-f]{6}\b/.test(readFileSync(p, "utf8").replace(/^\s*(\/\/|\*).*$/gm, "")))
      .map((p) => relative(root, p)));
    expect([...found].sort()).toEqual(Object.keys(allowed).sort());
  });

  it.each(["light", "dark"] as const)("can be read in %s", async (scheme) => {
    const c = await colorsIn(scheme);
    const pairs: [string, string, string][] = [
      ["ink on bg", c.ink, c.bg], ["ink on surface", c.ink, c.surface], ["ink2 on surface", c.ink2, c.surface], ["ink3 on surface", c.ink3, c.surface], ["ink3 on bg", c.ink3, c.bg],
      ["primary on bg", c.primary, c.bg], ["primary on surface", c.primary, c.surface], ["onPrimary on primary", c.onPrimary, c.primary], ["onAccent on accent", c.onAccent, c.accent],
      ["danger on surface", c.danger, c.surface], ["success on surface", c.success, c.surface], ["warning on surface", c.warning, c.surface],
      ["owed on its card", c.owed, c.owedSoft], ["ink on the owed card", c.ink, c.owedSoft], ["success on its card", c.success, c.successSoft],
      ["pending on surface", c.pending, c.surface], ["pending on bg", c.pending, c.bg],
    ];
    expect(pairs.filter(([, a, b]) => contrast(a, b) < 4.5).map(([name, a, b]) => `${name}: ${contrast(a, b).toFixed(2)}`)).toEqual([]);
  });

  it("lets a driver read the next stop in the sun", async () => {
    const c = await colorsIn("light");
    // 7 to 1 is the strict level. These are what a driver reads or taps at the curb.
    for (const [a, b] of [[c.ink, c.surface], [c.ink2, c.surface], [c.onPrimary, c.primary], [c.pending, c.surface], [c.onAccent, c.accent]] as const) expect(contrast(a, b)).toBeGreaterThan(7);
  });

  it.each(["light", "dark"] as const)("keeps each kind of stop easy to see in %s, in the list and on the map", async (scheme) => {
    const c = await colorsIn(scheme);
    for (const paint of Object.values(KIND_PAINT[scheme])) {
      expect(contrast(paint.ink, paint.fill)).toBeGreaterThan(4.5);
      for (const behind of [c.surface, c.navy950]) expect(contrast(paint.line, behind)).toBeGreaterThan(4.5);
    }
  });

  it("keep bag codes dark on white, so a scanner can read them at night", async () => {
    const view = await render(<ThemeProvider scheme="dark"><BagQR value="RPL-7KQ4WMXR-B1" /></ThemeProvider>);
    expect(view.getByText("#17181C on #FFFFFF")).toBeTruthy();
  });

  it("don't turn into driver-sized buttons at night", async () => {
    const night = await render(<ThemeProvider scheme="dark"><Button title="Go" testID="b" /></ThemeProvider>);
    expect(night.getByTestId("b")).toHaveStyle({ minHeight: 56, backgroundColor: palette.dark.primary });
    const glove = await render(<ThemeProvider scheme="dark" roomy><Button title="Go" testID="g" /></ThemeProvider>);
    expect(glove.getByTestId("g")).toHaveStyle({ minHeight: 64 });
  });
});

it("says where the bags really are before an account is deleted", () => {
  expect(activeDeletionBody(2, "Friday, May 1")).toBe("2 bags are at WashHQ and come back Friday, May 1. You can delete your account after they're delivered.");
  expect(activeDeletionBody(1, "Friday, May 1")).toBe("1 bag is at WashHQ and comes back Friday, May 1. You can delete your account after it's delivered.");
  expect(activeDeletionBody(3, "Monday, December 28", "booked")).toBe("You have a pickup booked for Monday, December 28. Cancel it, or delete your account after your bags come home.");
  expect(activeDeletionBody(3, null, "washhq")).toBe("We have 3 bags of yours. You can delete your account after they're delivered.");
  expect(activeDeletionBody(1, null, "store")).toMatch(/store order/);
});
