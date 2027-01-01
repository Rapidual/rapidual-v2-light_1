import { caught, crashEvent, framesOf, reportCrash, watched } from "./crash.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  const left = JSON.stringify(actual), right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${left} !== ${right}`);
}
const env = (values: Record<string, string>) => ({ get: (name: string) => values[name] });
const DSN = "https://public@example.test/7";
const ask = () => new Request("https://example.test/functions/v1/x?email=nora@example.com", { method: "POST" });

Deno.test("no SENTRY_DSN, or a blank or broken one, sends nothing at all", async () => {
  let calls = 0;
  const send = (() => { calls += 1; return Promise.resolve(new Response()); }) as typeof fetch;
  for (const values of [{}, { SENTRY_DSN: "  " }, { SENTRY_DSN: "not a dsn" }]) assertEquals(await reportCrash("off", new Error("x"), 500, env(values as Record<string, string>), send), false);
  assertEquals(calls, 0);
});

Deno.test("with one, a report goes out, and the same one waits a minute", async () => {
  const sent: { url: string; body: string }[] = [];
  const send = ((url: string, init: RequestInit) => { sent.push({ url, body: String(init.body) }); return Promise.resolve(new Response()); }) as unknown as typeof fetch;
  const on = env({ SENTRY_DSN: DSN, SENTRY_ENVIRONMENT: "staging" });
  assertEquals([await reportCrash("refund-order", new TypeError("nope"), 500, on, send), await reportCrash("refund-order", new TypeError("nope"), 500, on, send), await reportCrash("refund-order", new TypeError("other"), 500, on, send)], [true, false, true]);
  assertEquals(sent[0].url, "https://example.test/api/7/envelope/");
  const [head, item, event] = sent[0].body.split("\n").map((line) => JSON.parse(line));
  assertEquals([head.event_id, item.type, event.environment, event.tags, event.exception.values[0].type], [event.event_id, "event", "staging", { function: "refund-order", status: "500" }, "TypeError"]);
  if (!event.exception.values[0].stacktrace.frames.length) throw new Error("where it broke is missing");
});

Deno.test("who, where, and how they pay never leave", () => {
  const said = JSON.stringify(crashEvent("x", new Error("nora@example.com, 7145550100, 210 Marine Ave, Newport Beach, CA 92662, card 4242 4242 4242 4242, pi_3Nabcdefgh123"), 500, "production"));
  for (const secret of ["nora", "5550100", "Marine", "92662", "4242", "pi_3N"]) if (said.includes(secret)) throw new Error(`${secret} got through: ${said}`);
});

Deno.test("a report that can't be sent changes nothing", async () => {
  assertEquals(await reportCrash("down", new Error("x"), 500, env({ SENTRY_DSN: DSN }), (() => Promise.reject(new Error("no network"))) as typeof fetch), false);
});

Deno.test("only our own faults are reported, and the answer is the same", async () => {
  const seen: string[] = [];
  const report = (name: string, error: unknown, status: number) => { seen.push(`${name} ${status} ${(error as Error).message}`); return Promise.resolve(); };
  const run = async (handler: (req: Request) => Response) => (await watched("x", handler, report)(ask())).status;
  assertEquals([await run(() => new Response("", { status: 200 })), await run(() => new Response("", { status: 402 })), await run(() => new Response("", { status: 503 }))], [200, 402, 503]);
  assertEquals(seen, []);
  assertEquals(await run(() => new Response("", { status: 500 })), 500);
  assertEquals(await run((req) => { caught(req, new Error("the real one")); return new Response("", { status: 503 }); }), 503);
  let threw = false;
  try { await watched("x", () => { throw new Error("nobody caught it"); }, report)(ask()); } catch { threw = true; }
  assertEquals([threw, seen], [true, ["x 500 x answered 500", "x 503 the real one", "x 500 nobody caught it"]]);
});

Deno.test("where it broke, newest last, and ours told from a library's", () => {
  assertEquals(framesOf("Error: x\n    at charge (file:///home/deno/functions/refund-order/index.ts:12:5)\n    at npm:stripe@1/index.js:3:1"), [
    { function: "?", filename: "npm:stripe@1/index.js", lineno: 3, colno: 1, in_app: false },
    { function: "charge", filename: "functions/refund-order/index.ts", lineno: 12, colno: 5, in_app: true },
  ]);
});
