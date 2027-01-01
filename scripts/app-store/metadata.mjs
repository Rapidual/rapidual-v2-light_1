#!/usr/bin/env node
/**
 * Writes docs/app-store/metadata.md: every word and answer App Store Connect asks for, on one page to paste from.
 * Nothing is typed here twice. The listing comes from apps/consumer/store.config.js, and the age rating and privacy answers
 * from docs/app-store-submission.md, which tests already check against the app. Run it after changing either.
 *
 *   node scripts/app-store/metadata.mjs
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const PAGE = path.join(ROOT, "docs/app-store/metadata.md");
const require = createRequire(import.meta.url), CONFIG = path.join(ROOT, "apps/consumer/store.config.js");

/** The listing with these services on. It reads the same switches `eas metadata:push` does, and no sign-in. */
export function listing(on = {}) {
  const before = { ...process.env };
  for (const name of Object.keys(process.env)) if (/^APP_(REVIEW|LISTING)_/.test(name)) delete process.env[name];
  Object.assign(process.env, on);
  delete require.cache[CONFIG];
  try { return require(CONFIG).apple; } finally { process.env = before; delete require.cache[CONFIG]; }
}
/** The table that follows a line in the submission guide. */
function table(guide, after) {
  const from = guide.indexOf(after);
  if (from < 0) throw new Error(`docs/app-store-submission.md no longer says "${after}"`);
  const lines = guide.slice(from).split("\n"), start = lines.findIndex((l) => l.startsWith("|"));
  return lines.slice(start, lines.findIndex((l, i) => i > start && !l.startsWith("|"))).join("\n");
}
const box = (text) => `\`\`\`text\n${text}\n\`\`\``;
const size = (text, most) => `${[...text].length} of ${most}`;

export function page() {
  const guide = fs.readFileSync(path.join(ROOT, "docs/app-store-submission.md"), "utf8");
  const full = listing({ APP_LISTING_STORES: "on", APP_LISTING_PICKUP_NOW: "on" }), plain = listing();
  const i = full.info["en-US"], p = plain.info["en-US"], words = i.keywords.join(",");
  return `# App Store metadata

Made by \`node scripts/app-store/metadata.mjs\`. Don't edit this page: change \`apps/consumer/store.config.js\` or [app-store-submission.md](../app-store-submission.md) and run it again. A test fails if they disagree.

\`eas metadata:push\` can send the words for you. This page is for reading them first, or pasting by hand. Nothing here has been sent to Apple.

**This is the full launch: laundry, Same-Day Stores, and Pick up now.** Apple rejects a listing for something the reviewer can't find. If a service is off on the day you submit, leave its part out. What changes is under each one.

## The words

**Name** (${size(i.title, 30)})

${box(i.title)}

**Subtitle** (${size(i.subtitle, 30)})

${box(i.subtitle)}

With stores off: \`${p.subtitle}\`

**Promotional text** (${size(i.promoText, 170)}). You can change this one any time, without a review.

${box(i.promoText)}

**Description** (${size(i.description, 4000)}). With a service off, leave out its paragraph: PICK UP NOW, or SAME-DAY STORES.

${box(i.description)}

**Keywords** (${size(words, 100)})

${box(words)}

**What's new**

${box(i.releaseNotes)}

## Links

| | |
| --- | --- |
| Support | ${i.supportUrl} |
| Privacy policy | ${i.privacyPolicyUrl} |
| Marketing | ${i.marketingUrl} |

All three have to open in a private browser window before you submit. The website has to be deployed first.

## The rest of the page

| | |
| --- | --- |
| Category | ${full.categories.map((c) => c[0] + c.slice(1).toLowerCase()).join(", then ")} |
| Copyright | ${full.copyright} |
| Price | Free |
| Where | United States only |
| Version | ${full.version}, released by hand, over seven days |

## Age rating

It comes out **4+**. People still have to be 18 to have an account, and the Terms say so. Apple's rating is about what's in the app, and that's separate.

${table(guide, "### Age rating, question by question")}

## App Privacy

**Yes, we collect data.** Tick exactly these. All of them are **linked** to the person, and **none** is used for tracking. Use **App Functionality** for each one, except where it says Analytics.

${table(guide, "## 4. App Privacy")}

If the build has crash reporting on (\`EXPO_PUBLIC_SENTRY_DSN\`), add **Crash Data**: App Functionality, not linked, not tracking. Leave everything else off.

## For the reviewer

**Notes** (${size(full.review.notes, 4000)}). With a service off, run \`eas metadata:push\` without its switch, or leave out its lines.

${box(full.review.notes)}

**Contact:** your name, the phone ${full.review.phone}, and an email you read.

### The two accounts

No sign-in is written here, or anywhere in this repository. You make both in the app, and type them into App Store Connect yourself. The steps are in [app-store-review.md](../app-store-review.md), section 2.

| | Customer | Driver |
| --- | --- | --- |
| Where the sign-in goes | App Review Information, the sign-in boxes | A text file attached there |
| Made with | A new email you can read | A second one |
| Needs | An address in 92660, a card, and one booked pickup | \`is_driver\` on, license and insurance dates if \`document_gate\` is on, and that same pickup assigned |
| Shows Apple | Booking, prices, Orders, bag tags, and the Shop | Why the app asks for location in the background |
| After the review | Cancel the pickup. Nothing was charged | Turn \`is_driver\` off |

Attach a one-minute recording of a driver going online and opening Apple Maps. Keep someone watching Admin while Apple looks, because a reviewer may place a real order.

## Pictures

[screenshots.md](screenshots.md).
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fs.mkdirSync(path.dirname(PAGE), { recursive: true });
  fs.writeFileSync(PAGE, page());
  console.log("Wrote docs/app-store/metadata.md");
}
