import fs from "node:fs";
import path from "node:path";

/** Xcode 27 and scenes go together. With one and not the other, the app closes as it opens on iOS 27. */
const read = (file: string) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
type Profile = { extends?: string; ios?: { image?: string } };
const profiles = (JSON.parse(read("eas.json")) as { build: Record<string, Profile> }).build;
const image = (name: string): string | undefined => profiles[name]?.ios?.image ?? (profiles[name]?.extends ? image(profiles[name]!.extends!) : undefined);

it("builds every profile with Xcode 27, by name, because Expo picks 26 for SDK 57", () => {
  for (const name of Object.keys(profiles)) expect(`${name}: ${image(name)}`).toMatch(/: macos-\S+-xcode-27\.\d+$/);
});
it("turns on scenes, and has a version no phone on the old build shares", () => {
  const config = read("app.config.ts");
  expect(config).toContain("enableSceneSupport: true");
  expect(config).not.toContain('version: "1.2.0"');
});
