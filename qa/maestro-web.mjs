/**
 * Runs a Maestro flow against a web build of the app, for when there's no simulator.
 * It knows only the commands our flows use, and stops on any other. It doesn't
 * replace Maestro: nothing native runs here.
 *
 *   PLAYWRIGHT=/path/to/playwright-core/index.js CHROME=/usr/bin/google-chrome \
 *     node qa/maestro-web.mjs http://127.0.0.1:8081 maestro/driver-pickup.yaml NAME=value ...
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import yaml from "js-yaml";

const [url, file, ...pairs] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright-core");
const given = Object.fromEntries(pairs.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox", "--no-proxy-server"] });
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, timezoneId: "America/Los_Angeles", geolocation: { latitude: 33.6162, longitude: -117.8906 }, permissions: ["geolocation"] });
const page = await context.newPage();

/** ${NAME}, and ${NAME == "value"}, which is all our flows use. */
const fill = (value, env) => String(value).replace(/\$\{\s*(\w+)\s*(?:==\s*"([^"]*)")?\s*\}/g, (_, name, equals) => (equals === undefined ? env[name] ?? "" : String(env[name] === equals)));
const find = (target, env) => {
  if (typeof target === "string") return page.getByText(new RegExp(`^${fill(target, env)}$`)).last();
  return target.id ? page.getByTestId(fill(target.id, env)).last() : find(target.text, env);
};
const known = (name, step, keys) => {
  const extra = Object.keys(step ?? {}).filter((k) => !keys.includes(k));
  if (extra.length) throw new Error(`${name}: this runner doesn't know ${extra.join(", ")}`);
};

const COMMANDS = {
  launchApp: async () => { await context.clearCookies(); await page.goto(url); },
  extendedWaitUntil: async (step, env) => { known("extendedWaitUntil", step, ["visible", "timeout"]); await find(step.visible, env).waitFor({ timeout: step.timeout }); },
  assertVisible: async (step, env) => find(step, env).waitFor({ timeout: 7000 }),
  tapOn: async (step, env) => { await find(step, env).click({ timeout: 17000 }); await page.waitForTimeout(600); },
  inputText: async (step, env) => page.keyboard.type(fill(step, env)),
  hideKeyboard: async () => undefined,
  swipe: async (step, env) => {
    known("swipe", step, ["from", "direction", "duration"]);
    const box = await find(step.from, env).boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 30, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 5, y, { steps: 20 });
    await page.mouse.up();
  },
  runFlow: async (step, env, dir) => {
    if (typeof step === "string") return run(join(dir, step), env);
    known("runFlow", step, ["when", "file", "env", "commands"]);
    if (step.when?.true !== undefined && fill(step.when.true, env) !== "true") return console.log("  (skipped)");
    if (step.when?.visible && !(await find(step.when.visible, env).isVisible())) return undefined;
    const inner = { ...env, ...Object.fromEntries(Object.entries(step.env ?? {}).map(([k, v]) => [k, fill(v, env)])) };
    return step.file ? run(join(dir, step.file), inner) : steps(step.commands, inner, dir);
  },
};

async function steps(list, env, dir) {
  for (const step of list) {
    const [name, body] = typeof step === "string" ? [step, null] : Object.entries(step)[0];
    if (!COMMANDS[name]) throw new Error(`this runner doesn't know ${name}`);
    const what = typeof body === "string" ? (name === "inputText" ? body.replace(/^[^$].*/, "text") : body) : body?.id ?? body?.visible?.id ?? body?.visible ?? body?.from?.id ?? "";
    console.log(" ", name, typeof what === "string" ? what : "");
    await COMMANDS[name](body, env, dir);
  }
}

async function run(path, outer) {
  const docs = yaml.loadAll(readFileSync(path, "utf8"));
  const env = { ...Object.fromEntries(Object.entries(docs[0].env ?? {}).map(([k, v]) => [k, fill(v, outer)])), ...outer };
  await steps(docs[1], env, dirname(path));
}

try {
  await run(file, given);
  console.log("PASS", file);
} catch (error) {
  await page.screenshot({ path: "/tmp/maestro-web-failure.png" });
  console.log("FAIL", file, error.message.split("\n")[0], "(see /tmp/maestro-web-failure.png)");
  process.exitCode = 1;
}
await browser.close();
