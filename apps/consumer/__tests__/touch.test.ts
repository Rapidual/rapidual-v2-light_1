import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * Every button in the app: it says what it is, VoiceOver can name it, and a thumb can hit it. Reads the source, so a new
 * screen is checked the day it's written.
 */
const REPO = join(__dirname, "../../..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") ? [p] : []; });
const files = ["apps/consumer/app", "apps/consumer/src", "packages/ui/src"].flatMap((d) => walk(join(REPO, d)));

/** Big for a reason this can't see: a card, a picture, or a size worked out above. */
const BIG: Record<string, number> = {
  "apps/consumer/app/(tabs)/index.tsx": 5,
  "apps/consumer/app/rate/[id].tsx": 3,
  "apps/consumer/src/components/PaymentNeeded.tsx": 1,
  "apps/consumer/src/components/SavingsPanel.tsx": 2,
  "apps/consumer/src/components/activity/LiveOrderCard.tsx": 1,
  "apps/consumer/src/components/driver/DriverPhotos.tsx": 2,
  // Each is a logo or a photo with its name.
  "apps/consumer/app/(tabs)/marketplace.tsx": 1,
  "apps/consumer/src/sameday/LaundryRun.tsx": 1,
  "apps/consumer/src/sameday/StoresOnHome.tsx": 1,
  "apps/consumer/src/sameday/parts.tsx": 2,
  "apps/consumer/src/partner/SwapPicker.tsx": 1,
  "apps/consumer/src/staff/components/DriverHome.tsx": 1,
  "apps/consumer/src/staff/route/RouteDay.tsx": 2,
  "packages/ui/src/Stepper.tsx": 1,
};
const TALL = /minHeight: ?(4[4-9]|[5-9]\d|\d{3})|height: ?(4[4-9]|[5-9]\d)\b|\bpy-[3-9]|\bh-1[1-9]|\bp-[3-9]|styles\./;

const found = { role: [] as string[], label: [] as string[], small: [] as string[] };
for (const file of files) {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (n: ts.Node): void => {
    const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (el?.tagName.getText() === "Pressable") {
      const attrs = el.attributes.properties;
      const a = new Map(attrs.filter(ts.isJsxAttribute).map((p) => [p.name.getText(), p.initializer?.getText() ?? "true"]));
      const inside = n.getText().slice(el.getText().length);
      if (a.has("onPress") && !attrs.some(ts.isJsxSpreadAttribute)) {
        const at = `${relative(REPO, file)}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
        if (!a.has("accessibilityRole")) found.role.push(at);
        if (!a.has("accessibilityLabel") && !/<(Text|EtaText)|children/.test(inside)) found.label.push(at);
        if (!a.has("hitSlop") && !TALL.test(`${a.get("style") ?? ""} ${a.get("className") ?? ""}`) && !/<Card|<View className="[^"]*\bp-[3-9]/.test(inside)) found.small.push(at);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
}

it("every button says it's one, and has a name", () => {
  expect(files.length).toBeGreaterThan(150);
  expect(found.role).toEqual([]);
  expect(found.label).toEqual([]);
});

it("every button is at least 44 points tall, or reaches past its edges", () => {
  const counts: Record<string, number> = {};
  for (const at of found.small) counts[at.slice(0, at.lastIndexOf(":"))] = (counts[at.slice(0, at.lastIndexOf(":"))] ?? 0) + 1;
  // A new small one fails here. Make it 44 points, give it hitSlop, or, if it's big already, add it to BIG.
  expect(Object.entries(counts).filter(([file, n]) => n > (BIG[file] ?? 0)).map(([file]) => found.small.filter((s) => s.startsWith(file)))).toEqual([]);
  expect(Object.keys(BIG).filter((file) => (counts[file] ?? 0) < BIG[file]!)).toEqual([]);
});

it("icons come from the one font we use", () => {
  // The package's front door brings every icon font it has, 3.5 MB of them.
  expect(files.filter((f) => /from "@expo\/vector-icons"/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f))).toEqual([]);
});
