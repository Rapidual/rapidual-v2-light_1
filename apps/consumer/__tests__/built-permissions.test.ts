import { execFileSync } from "node:child_process";
import { join } from "node:path";

/**
 * What the finished iPhone app says, after every library has had its turn. Reading app.config.ts isn't enough: one library's
 * setting deleted the reason another had added for the camera, and the app closed itself whenever the camera opened.
 */
const built = (): Record<string, unknown> => {
  const said = execFileSync("npx", ["expo", "config", "--type", "introspect", "--json"], { cwd: join(__dirname, ".."), encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(said.slice(said.indexOf("{")))._internal.modResults.ios.infoPlist;
};

it("gives iOS a reason for everything the app opens", () => {
  const plist = built();
  for (const key of ["NSCameraUsageDescription", "NSPhotoLibraryUsageDescription", "NSLocationWhenInUseUsageDescription", "NSCalendarsWriteOnlyAccessUsageDescription"]) {
    expect({ key, said: String(plist[key]) }).toEqual({ key, said: expect.stringMatching(/Rapidual/) });
  }
  // Never asked for, so never mentioned.
  expect(plist.NSMicrophoneUsageDescription).toBeUndefined();
  expect(plist.NSFaceIDUsageDescription).toBeUndefined();
}, 120_000);
