import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import ts from "typescript";
import { PICKUP_WINDOWS, SERVICE_END, SERVICE_HOURS } from "@rapidual/shared";

/**
 * A number in customer text is a promise. Each one is in docs/number-sources.md with where
 * it comes from. This reads the words out of the app's own source, so a new one can't slip in.
 */
const APP = join(__dirname, "..");
const DOC = readFileSync(join(APP, "../../docs/number-sources.md"), "utf8");
const ALLOWED = [...DOC.split("## Numbers written into the words")[1]!.split("\n## ")[0]!.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);

// Staff see their own screens. The savings card's inputs have SOURCES.md. The service hours have their own test below.
const SKIP = /node_modules|__tests__|\.test\.|\/src\/(dev|staff|partner)\/|\/app\/\((admin|washhq|drive|partner)\)\/|adminNumbers|serviceWeek\.ts|sustainability\.ts|retailers?(Marks)?\.ts/;
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  return SKIP.test(e.isDirectory() ? `${path}/` : path) ? [] : e.isDirectory() ? files(path) : /\.tsx?$/.test(e.name) ? [path] : [];
});
const CLAIM = /\$\d|\d%|\b\d+(\.\d+)?(\s|-)(minutes?|mins?|hours?|days?|weeks?|months?|years?|seconds?|miles?|mi|lbs?|pounds?|kg|kwh|gallons?|bags?|stores?|stops?|zips?|cities|times|drivers?|customers?|stars?|points?|digits?|digit|business)\b|\b\d+\s?(AM|PM)\b|\busually\b|\bon average\b|\bmost (used|take)\b|\border most\b/i;

function words(path: string): { at: string; said: string }[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { at: string; said: string }[] = [];
  const walk = (node: ts.Node) => {
    const text = ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text
      : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((s) => `{}${s.literal.text}`).join("") : null;
    const said = text?.replace(/\s+/g, " ").trim();
    // Styles have numbers too: "px-5 mb-3".
    const style = said !== undefined && /(^|\s)-?[a-z]+(-[a-z]+)*-(\[|\d)/.test(said);
    if (said && !style && / /.test(said) && CLAIM.test(said)) out.push({ at: `${relative(APP, path)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, said });
    ts.forEachChild(node, walk);
  };
  walk(source);
  return out;
}
const found = [join(APP, "app"), join(APP, "src"), join(APP, "../../packages/ui/src"), join(APP, "../../packages/shared/src"), join(APP, "../../packages/utils/src")].flatMap(files).flatMap(words);

it("every number in customer text has a source on file", () => {
  expect(ALLOWED.length).toBeGreaterThan(10);
  expect(found.length).toBeGreaterThan(10);
  expect(found.filter((f) => !ALLOWED.some((a) => f.said.includes(a)))).toEqual([]);
});

it("no source is left behind for words that are gone", () => {
  expect(ALLOWED.filter((a) => !found.some((f) => f.said.includes(a)))).toEqual([]);
});

it("the hours we say are the hours people can book", () => {
  const hour = (h: number) => `${h > 12 ? h - 12 : h} ${h >= 12 ? "PM" : "AM"}`;
  expect(SERVICE_HOURS).toContain(`${hour(PICKUP_WINDOWS[0].startHour)} to ${hour(PICKUP_WINDOWS.at(-1)!.endHour)}`);
  expect(SERVICE_END).toBe(hour(PICKUP_WINDOWS.at(-1)!.endHour));
});
