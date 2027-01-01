/**
 * Runs a Maestro flow against the web build. It knows only the commands our flows use, and stops on
 * any other, so a flow that passes here says the same thing to Maestro on an iPhone.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadAll } from "js-yaml";

/** `shot(name)` is called with a page after the flow ends, pass or fail. */
export async function runFlow(browser, { url, file, given, log = () => undefined, shot = async () => undefined, scale = 1, dark = false }) {
  const context = await browser.newContext({
    viewport: { width: 402, height: 778 }, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light", timezoneId: "America/Los_Angeles",
    geolocation: { latitude: 33.6162, longitude: -117.8906 }, permissions: ["geolocation"],
  });
  const page = await context.newPage();
  const crashes = [];
  page.on("pageerror", (e) => { if (!/is not available on web/.test(e.message)) crashes.push(e.message.split("\n")[0]); });

  // What the server refused goes in the log, next to the step that asked.
  page.on("response", async (r) => { if (r.status() >= 400) log(`  ${r.status()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => "")).slice(0, 300)}`); });

  /** ${NAME}, and ${NAME == "value"}, which is all our flows use. */
  const fill = (value, env) => String(value).replace(/\$\{\s*(\w+)\s*(?:==\s*"([^"]*)")?\s*\}/g, (_, name, equals) => (equals === undefined ? env[name] ?? "" : String(env[name] === equals)));
  const find = (target, env) => {
    const all = typeof target === "string" || target.text ? ((words) => page.getByText(words).or(page.getByLabel(words)))(new RegExp(`^${fill(target.text ?? target, env)}$`)) : page.getByTestId(fill(target.id, env));
    if (target.index !== undefined) return all.locator("visible=true").nth(target.index);
    // A screen underneath stays in the page. The one in front is last.
    return all.locator("visible=true").last();
  };
  const known = (name, step, keys) => {
    const extra = Object.keys(step ?? {}).filter((k) => !keys.includes(k));
    if (extra.length) throw new Error(`${name}: this runner doesn't know ${extra.join(", ")}`);
  };

  /** On the screen now, the way a phone means it. A browser scrolls to what it taps. A phone taps what it sees. */
  const onScreen = async (it, timeout, tap = false) => {
    await it.waitFor({ timeout });
    const until = Date.now() + 2500;
    for (;;) {
      const box = await it.boundingBox();
      const from = tap ? box && box.y + box.height / 2 : box?.y, to = tap ? from : box && box.y + box.height;
      if (box && from < page.viewportSize().height && to > 0) return;
      if (Date.now() > until) throw new Error("it's off the screen. Scroll to it first");
      await page.waitForTimeout(150);
    }
  };
  /** iOS reads a button, and everything in it, as one thing with one label. What's inside can't be found on its own. */
  const reachable = async (it, step, env) => {
    const outer = await it.evaluate((el) => {
      const ONE = '[role="button"],[role="link"],[role="tab"],[role="radio"],[role="switch"],[role="checkbox"],[tabindex="0"],button,a';
      const around = el.parentElement?.closest(ONE);
      return around && !el.matches(ONE) ? around.getAttribute("aria-label") ?? around.innerText.trim().replace(/\s*\n\s*/g, ", ") : null;
    });
    if (outer === null) return;
    const text = typeof step === "string" ? step : step.text;
    if (!text) throw new Error("it's inside a button, and a phone only sees the button");
    if (!new RegExp(`^${fill(text, env)}$`).test(outer)) throw new Error(`a phone reads this as "${outer}"`);
  };
  /** On a phone, a field's own words count as text too, and the first match wins. */
  const onlyOne = async (step, env) => {
    if (typeof step !== "string" && !step.text) return;
    const words = new RegExp(`^${fill(step.text ?? step, env)}$`);
    for (const field of await page.locator("input:visible, textarea:visible").all()) if (words.test(await field.inputValue())) throw new Error("a field says this too, and a phone would tap that");
  };

  const COMMANDS = {
    launchApp: async () => { await page.goto(`${url}/?fs=${scale}`); },
    extendedWaitUntil: async (step, env) => {
      known("extendedWaitUntil", step, ["visible", "notVisible", "timeout"]);
      if (step.notVisible) await find(step.notVisible, env).waitFor({ state: "hidden", timeout: step.timeout });
      else { await onScreen(find(step.visible, env), step.timeout); await reachable(find(step.visible, env), step.visible, env); }
    },
    assertVisible: async (step, env) => { await onScreen(find(step, env), 7000); await reachable(find(step, env), step, env); },
    assertNotVisible: async (step, env) => { if (await find(step, env).isVisible()) throw new Error("it's on the screen"); },
    tapOn: async (step, env) => { await onlyOne(step, env); await onScreen(find(step, env), 17000, true); await reachable(find(step, env), step, env); await find(step, env).click({ timeout: 17000 }); await page.waitForTimeout(400); },
    inputText: async (step, env) => page.keyboard.type(fill(step, env)),
    pressKey: async (step) => { if (step !== "Enter") throw new Error(`this runner doesn't know the ${step} key`); await page.keyboard.press("Enter"); await page.waitForTimeout(400); },
    scrollUntilVisible: async (step, env) => { known("scrollUntilVisible", step, ["element", "timeout", "direction", "centerElement"]); const it = find(step.element, env); await it.waitFor({ timeout: step.timeout ?? 20000 }); await it.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); },
    swipe: async (step, env) => {
      known("swipe", step, ["from", "direction", "duration"]);
      const from = find(step.from, env);
      await from.scrollIntoViewIfNeeded();
      const box = await from.boundingBox();
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      // Where Maestro lets go, whatever it started from.
      await page.mouse.move(page.viewportSize().width * 0.9, y, { steps: 20 });
      await page.mouse.up();
    },
    takeScreenshot: async (step) => shot(page, step),
    runFlow: async (step, env, dir) => {
      if (typeof step === "string") return run(join(dir, step), env);
      known("runFlow", step, ["when", "file", "env", "commands"]);
      if (step.when?.true !== undefined && fill(step.when.true, env) !== "true") return undefined;
      if (step.when?.visible && !(await find(step.when.visible, env).isVisible())) return undefined;
      const inner = { ...env, ...Object.fromEntries(Object.entries(step.env ?? {}).map(([k, v]) => [k, fill(v, env)])) };
      return step.file ? run(join(dir, step.file), inner) : steps(step.commands, inner, dir);
    },
  };
  async function steps(list, env, dir) {
    for (const step of list) {
      const [name, body] = typeof step === "string" ? [step, null] : Object.entries(step)[0];
      if (!COMMANDS[name]) throw new Error(`this runner doesn't know ${name}`);
      const what = typeof body === "string" ? (name === "inputText" ? "text" : body) : body?.id ?? body?.visible?.id ?? body?.visible ?? body?.element?.id ?? body?.from?.id ?? "";
      log(`${name} ${typeof what === "string" ? what : ""}`);
      try { await COMMANDS[name](body, env, dir); } catch (e) { if (e.step) throw e; throw Object.assign(new Error(`${name} ${what}: ${e.message.split("\n")[0]}`), { step: true }); }
    }
  }
  async function run(path, outer) {
    const docs = loadAll(readFileSync(path, "utf8"));
    const env = { ...Object.fromEntries(Object.entries(docs[0].env ?? {}).map(([k, v]) => [k, fill(v, outer)])), ...outer };
    await steps(docs[1], env, dirname(path));
  }

  const started = Date.now();
  let error = null;
  try {
    await run(file, given);
    if (crashes.length) throw new Error(`The app threw: ${crashes[0]}`);
  } catch (e) { error = e.message; }
  await shot(page, error ? "failed" : "end").catch(() => undefined);
  await context.close();
  return { error, ms: Date.now() - started };
}
