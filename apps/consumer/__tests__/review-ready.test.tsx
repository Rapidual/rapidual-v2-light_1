/** What gets an app sent back by Apple, and can be read out of our own source: unfinished words, dead taps, and doors outside the store. */
import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import { Alert, Linking } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import ts from "typescript";

const mockPush = jest.fn(), mockReplace = jest.fn();
let mockScheme: "light" | "dark" = "light";
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, replace: mockReplace, back: jest.fn(), canGoBack: () => false }) }));
jest.mock("@rapidual/ui", () => { const real = jest.requireActual<typeof import("@rapidual/ui")>("@rapidual/ui"); return { ...real, useTheme: () => ({ ...real.useTheme(), scheme: mockScheme }) }; });
const mockApple = jest.fn();
jest.mock("expo-apple-authentication", () => {
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    isAvailableAsync: async () => true, signInAsync: () => mockApple(),
    AppleAuthenticationButtonType: { CONTINUE: 1 }, AppleAuthenticationButtonStyle: { WHITE: 0, BLACK: 2 }, AppleAuthenticationScope: {},
    AppleAuthenticationButton: ({ buttonStyle, buttonType, onPress, testID }: { buttonStyle: number; buttonType: number; onPress: () => void; testID: string }) => <Pressable testID={testID} accessibilityLabel={`apple ${buttonType} ${buttonStyle}`} onPress={onPress} />,
  };
});

import Look from "../app/(auth)/look";
import { SocialButtons } from "@/components/SocialButtons";
import { call, call911, callSupport, emailSupport, openPage } from "@/lib/reach";

const APP = join(__dirname, "..");
// An admin's own screens can name a migration, and a build for testers can say so.
const SKIP = /node_modules|__tests__|\.test\.|\/src\/(dev|admin|feedback)\/|\/app\/\(admin\)\//;
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  return SKIP.test(e.isDirectory() ? `${path}/` : path) ? [] : e.isDirectory() ? files(path) : /\.tsx?$/.test(e.name) ? [path] : [];
});
const all = [join(APP, "app"), join(APP, "src"), join(APP, "../../packages/ui/src")].flatMap(files);
/** Words with a space in them: what a person could read, and not a name in the code. */
const said = all.flatMap((path) => {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), out: { at: string; words: string }[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return;
    const text = ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((s) => `{}${s.literal.text}`).join("") : "";
    const words = text.replace(/\s+/g, " ").trim();
    if (/[A-Za-z] [A-Za-z]/.test(words)) out.push({ at: relative(APP, path), words });
    ts.forEachChild(node, walk);
  };
  walk(source);
  return out;
});

describe("Words Apple sends an app back for", () => {
  const find = (what: RegExp) => said.filter((s) => what.test(s.words)).map((s) => `${s.at}: ${s.words}`);
  it("reads real sentences", () => expect(said.length).toBeGreaterThan(1500));
  it("has no test, beta, or unfinished words", () => {
    expect(find(/\b(beta|testflight|tbd|lorem|ipsum|todo|placeholder|demo|supabase|isn't configured|pilot|test (account|mode|driver|customer)s?)\b/i)).toEqual([]);
  });
  it("says coming soon for miles and CO₂ only, until a real route is measured", () => {
    const soon = new Set(said.filter((s) => /coming soon/i.test(s.words)).map((s) => s.at));
    expect([...soon].sort()).toEqual(["app/impact.tsx", "src/building/data.ts", "src/components/SavingsPanel.tsx", "src/impact/ImpactCard.tsx"]);
  });
  it("never sounds like something Apple would have to sell", () => {
    expect(find(/\b(unlock|premium|upgrade to|go pro|in-app purchase|digital|buy (credits|coins|points)|subscribe (now|to)|free trial)\b/i)).toEqual([]);
  });
  it("sends nobody out of the app to pay", () => {
    expect(find(/checkout\.stripe\.com|buy\.stripe\.com|paypal|venmo|pay (on|at) (our|the) (website|site)/i)).toEqual([]);
  });
});

it("opens anything outside through one place, so no tap does nothing", () => {
  const direct = all.filter((f) => /Linking\.openURL/.test(readFileSync(f, "utf8"))).map((f) => relative(APP, f)).sort();
  // These two show the problem on the page itself.
  expect(direct).toEqual(["app/legal.tsx", "src/components/LegalNote.tsx", "src/lib/reach.ts"]);
});

it("says what to do on an iPad, which can't call, or a phone with no Mail", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no app for this"));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  callSupport(); emailSupport(); call911(); call("+19495550100", "(949) 555-0100"); openPage("https://www.epa.gov/x");
  await act(async () => undefined);
  expect(alert.mock.calls.map((c) => c[1])).toEqual(["Call us from a phone at (714) 321-1421.", "Write to us at thomas@rapidual.com.", "Call 911 from a phone.", "Call (949) 555-0100 from a phone.", "Go to www.epa.gov/x in your browser."]);
});

describe("Before anyone makes an account", () => {
  beforeEach(() => jest.clearAllMocks());
  it("shows what it costs, whether we come to them, and when", async () => {
    const view = await render(<Look />);
    expect(view.getByTestId("look-total")).toHaveTextContent("$13.00");
    await fireEvent.press(view.getByTestId("look-bags-more"));
    expect(view.getByTestId("look-total")).toHaveTextContent("$18.00");
    // A whole ZIP answers by itself. The number keys cover the button and have no Done.
    const check = async (zip: string) => { await fireEvent.changeText(view.getByTestId("look-zip"), zip); return view.getByTestId("look-answer"); };
    expect(await check("92660")).toHaveTextContent("Yes. We pick up in 92660, Newport Beach.");
    // A reviewer in Cupertino.
    expect(await check("95014")).toHaveTextContent(/^Not in 95014 yet\./);
    await fireEvent.changeText(view.getByTestId("look-zip"), "9501");
    expect(view.queryByTestId("look-answer")).toBeNull();
    await fireEvent.press(view.getByTestId("look-check"));
    expect(view.getByTestId("look-answer")).toHaveTextContent("Enter a 5-digit ZIP.");
    expect(view.getByText(/Irvine, Newport Beach.*Orange County, California/)).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("look-signup"));
    expect(mockReplace).toHaveBeenCalledWith("/(auth)/signup");
  });
  it.each([["light", 2], ["dark", 0]] as const)("uses Apple's own button, first, in the right color in %s", async (scheme, style) => {
    mockScheme = scheme;
    mockApple.mockRejectedValue(new Error("The user canceled"));
    const wrong = jest.fn();
    const view = await render(<SocialButtons onError={wrong} />);
    const apple = await view.findByTestId("social-apple");
    expect(apple.props.accessibilityLabel).toBe(`apple 1 ${style}`);
    expect(view.getByLabelText("Continue with Google")).toBeOnTheScreen();
    await fireEvent.press(apple);
    // Closing Apple's sheet isn't an error.
    expect(wrong.mock.calls).toEqual([[""]]);
  });
});
