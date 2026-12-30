#!/usr/bin/env node
/**
 * Reads a built iPhone app the way Apple's upload check does, and says what it would find. On a Mac:
 *
 *   node scripts/check-ios-app.mjs path/to/Rapidual.app        (from an .ipa: unzip it, then Payload/Rapidual.app)
 *
 * It looks at the real files inside: permissions, background modes, privacy manifests from every library, and which of
 * Apple's "say why" functions the program calls. It changes nothing and sends nothing.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Apple's five kinds, and what calling one looks like from outside the program. */
export const CALLS = {
  UserDefaults: /_OBJC_CLASS_\$_NSUserDefaults\b|_\$sSo14NSUserDefaultsC/,
  FileTimestamp: /\b_(getattrlist|getattrlistbulk|fgetattrlist|stat|fstat|fstatat|lstat|getattrlistat)\b|_NSFile(Creation|Modification)Date\b|_NSURL(ContentModification|Creation)DateKey\b/,
  SystemBootTime: /\b_mach_absolute_time\b|\bsystemUptime\b/,
  DiskSpace: /\b_(statfs|statvfs|fstatfs|fstatvfs)\b|_NSURLVolume\w*Capacity\w*Key\b|_NSFileSystem(Free)?Size\b/,
  ActiveKeyboards: /\bactiveInputModes\b/,
};
const data = (t) => t.NSPrivacyCollectedDataType.replace("NSPrivacyCollectedDataType", "");
const bare = (purpose) => purpose.replace("NSPrivacyCollectedDataTypePurpose", "");
const purposes = (t) => (t.NSPrivacyCollectedDataTypePurposes ?? []).map(bare);
const short = (type) => type.replace("NSPrivacyAccessedAPICategory", "");

/** What's wrong, and what's worth knowing. `calls` is the kinds the main program uses, `libs` every library's own manifest. */
export function judge({ plist, own, libs, calls }) {
  const wrong = [], modes = plist.UIBackgroundModes ?? [];
  if (modes.join() !== "location") wrong.push(`Background modes are ${modes.join(", ") || "none"}. Only location is used (2.5.4).`);
  for (const key of ["NSLocalNetworkUsageDescription", "NSBonjourServices", "NSMicrophoneUsageDescription", "NSFaceIDUsageDescription", "NSContactsUsageDescription", "NSUserTrackingUsageDescription"]) if (key in plist) wrong.push(`${key} is in the app, and nothing uses it.`);
  for (const [key, says] of Object.entries(plist)) if (/UsageDescription$/.test(key) && (!/Rapidual/.test(says) || /PRODUCT_NAME/.test(says))) wrong.push(`${key} doesn't say what Rapidual does with it: "${says}"`);
  if (plist.ITSAppUsesNonExemptEncryption !== false) wrong.push("The encryption question isn't answered in the app.");
  if (!own) return [...wrong, "There's no PrivacyInfo.xcprivacy in the app."];
  const declared = new Map((own.NSPrivacyAccessedAPITypes ?? []).map((t) => [short(t.NSPrivacyAccessedAPIType), t.NSPrivacyAccessedAPITypeReasons ?? []]));
  for (const kind of calls) if (!declared.get(kind)?.length) wrong.push(`The program uses ${kind}, and the manifest gives no reason.`);
  if (own.NSPrivacyTracking !== false || own.NSPrivacyTrackingDomains?.length) wrong.push("The manifest says it tracks people.");
  for (const { at, manifest } of libs) if (manifest.NSPrivacyTracking) wrong.push(`${at} says it tracks people. That needs Apple's permission prompt.`);
  // What a library ties to a person counts as ours. App Store Connect has to be told, too.
  const kept = new Map((own.NSPrivacyCollectedDataTypes ?? []).map((t) => [data(t), t.NSPrivacyCollectedDataTypePurposes ?? []]));
  for (const { at, manifest } of libs) for (const t of manifest.NSPrivacyCollectedDataTypes ?? []) {
    if (!t.NSPrivacyCollectedDataTypeLinked) continue;
    const missing = purposes(t).filter((p) => !(kept.get(data(t)) ?? []).map(bare).includes(p));
    if (!kept.has(data(t)) || missing.length) wrong.push(`${at} collects ${data(t)} tied to a person, for ${purposes(t).join(" and ")}. Our manifest doesn't say so.`);
  }
  return [...new Set(wrong)];
}

function plistOf(file) { return JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8", maxBuffer: 1 << 26 })); }
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isSymbolicLink() ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = process.argv[2];
  if (!app || !fs.existsSync(path.join(app, "Info.plist"))) { console.error("usage: node scripts/check-ios-app.mjs path/to/Rapidual.app"); process.exit(2); }
  const all = walk(app), plist = plistOf(path.join(app, "Info.plist")), at = path.join(app, "PrivacyInfo.xcprivacy");
  const libs = all.filter((f) => f.endsWith("PrivacyInfo.xcprivacy") && f !== at).map((f) => ({ at: path.relative(app, path.dirname(f)), manifest: plistOf(f) }));
  const program = path.join(app, plist.CFBundleExecutable), names = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 29 }); } catch (e) { return String(e.stdout ?? ""); } };
  const seen = `${names("nm", ["-u", program])}\n${names("otool", ["-v", "-s", "__TEXT", "__objc_methname", program])}`;
  const calls = Object.entries(CALLS).filter(([, what]) => what.test(seen)).map(([kind]) => kind);
  const own = fs.existsSync(at) ? plistOf(at) : null, wrong = judge({ plist, own, libs, calls });
  const size = (list) => list.reduce((n, f) => n + fs.statSync(f).size, 0), parts = new Map();
  for (const f of all) { const top = path.relative(app, f).split(path.sep), key = top[0] === "Frameworks" ? top.slice(0, 2).join("/") : top[0]; parts.set(key, (parts.get(key) ?? 0) + fs.statSync(f).size); }
  console.log(`### ${plist.CFBundleDisplayName} ${plist.CFBundleShortVersionString}, ${mb(size(all))} on the phone\n`);
  console.log("| Biggest parts | |\n|---|---|"); for (const [k, n] of [...parts].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`| ${k} | ${mb(n)} |`);
  console.log(`\n**Asks for:** ${Object.keys(plist).filter((k) => /UsageDescription$/.test(k)).join(", ")}\n\n**Runs in the background for:** ${(plist.UIBackgroundModes ?? []).join(", ")}\n\n**Calls Apple wants a reason for:** ${calls.join(", ")}\n`);
  console.log("| Library's own manifest | Gives reasons for | Says it collects |\n|---|---|---|");
  for (const { at: where, manifest: m } of libs.sort((a, b) => a.at.localeCompare(b.at))) console.log(`| ${where} | ${(m.NSPrivacyAccessedAPITypes ?? []).map((t) => `${short(t.NSPrivacyAccessedAPIType)} ${(t.NSPrivacyAccessedAPITypeReasons ?? []).join(" ")}`).join(", ") || "nothing"} | ${(m.NSPrivacyCollectedDataTypes ?? []).map((t) => `${data(t)}${t.NSPrivacyCollectedDataTypeLinked ? ", linked" : ""} (${purposes(t).join(", ")})`).join("; ") || "nothing"} |`);
  console.log(wrong.length ? `\n${wrong.map((w) => `- **Fix:** ${w}`).join("\n")}` : "\n**Nothing for Apple to send back.**");
  process.exit(wrong.length ? 1 : 0);
}
