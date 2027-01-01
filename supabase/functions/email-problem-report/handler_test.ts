import { assertEquals, assertMatch, assertStringIncludes } from "jsr:@std/assert@1";
import { signBody } from "../_shared/signedJob.ts";
import { buildEmail, buildFeedbackEmail, readFeedback, readReport } from "./email.ts";
import { handleRequest, RESEND_URL, type Deps } from "./handler.ts";

const ID = "a4600000-0000-4000-8000-000000000001";
const NOW = new Date("2027-01-08T18:00:00Z");
const SECRET = "test-only-not-a-secret";
const ROW = {
  id: ID, issue: "damage", details: "The blue shirt has a tear.", photo_path: "u/o/report-1.jpg", created_at: "2027-01-08T17:30:00Z",
  order_id: "b4600000-0000-4000-8000-00000000ab12", retail_order_id: null,
  customer_name: "Casey Customer", customer_phone: null, customer_email: "casey@example.test",
};

interface World { deps: Deps; sent: { url: string; init: RequestInit }[]; finished: (string | null)[] }
function world(over: Partial<Deps> = {}, status = 200): World {
  const sent: World["sent"] = [];
  const finished: World["finished"] = [];
  let open = true;
  return {
    sent, finished,
    deps: {
      secret: SECRET,
      config: { apiKey: "re_test", to: "founder@example.test", from: "Rapidual <reports@example.test>" },
      now: () => NOW,
      claim: () => { const row = open ? ROW : null; open = false; return Promise.resolve(row); },
      finish: (_letter, _id, error) => { finished.push(error); if (error) open = true; return Promise.resolve(); },
      send: (url, init) => { sent.push({ url: String(url), init: init! }); return Promise.resolve(new Response("{}", { status })); },
      ...over,
    },
  };
}
async function call(deps: Deps, over: { secret?: string; at?: Date; body?: unknown } = {}) {
  const body = JSON.stringify(over.body ?? { claim_id: ID, requested_at: Math.floor((over.at ?? NOW).getTime() / 1000) });
  return handleRequest(new Request("http://local/", {
    method: "POST", body, headers: { "x-report-signature": await signBody(body, over.secret ?? SECRET) },
  }), deps);
}

Deno.test("a new report is emailed once, to the configured address", async () => {
  const w = world();
  assertEquals(await (await call(w.deps)).json(), { ok: true, sent: true });
  assertEquals(w.sent[0]!.url, RESEND_URL);
  const headers = new Headers(w.sent[0]!.init.headers);
  assertEquals(headers.get("Idempotency-Key"), `problem-report/${ID}`);
  const mail = JSON.parse(String(w.sent[0]!.init.body));
  assertEquals(mail.to, ["founder@example.test"]);
  assertEquals(mail.reply_to, "casey@example.test");
  assertEquals(mail.subject, "Problem report: Damaged item, order #AB12");
  assertStringIncludes(mail.text, "The blue shirt has a tear.");
  assertStringIncludes(mail.text, "Photo: Yes.");
  assertEquals(/https?:|report-1/.test(mail.text), false);
  assertMatch(mail.text, /When: Fri, Jan 8.*9:30/);
  assertEquals(w.finished, [null]);

  assertEquals(await (await call(w.deps)).json(), { ok: true, sent: false });
  assertEquals(w.sent.length, 1);
});

Deno.test("a provider failure is recorded and the next try sends the same key", async () => {
  const w = world({}, 500);
  assertEquals((await call(w.deps)).status, 502);
  assertEquals(w.finished, ["email provider returned 500"]);
  assertEquals((await call(w.deps)).status, 502);
  const keys = w.sent.map((s) => new Headers(s.init.headers).get("Idempotency-Key"));
  // Resend refuses the key if the body changed.
  assertEquals(w.sent[0]!.init.body, w.sent[1]!.init.body);
  assertEquals(keys, [`problem-report/${ID}`, `problem-report/${ID}`]);
});

Deno.test("a dropped connection is a failure, not a sent email", async () => {
  const w = world({ send: () => Promise.reject(new TypeError("network")) });
  assertEquals((await call(w.deps)).status, 502);
  assertEquals(w.finished, ["email provider could not be reached"]);
});

Deno.test("an unsigned, badly signed, or old request reads nothing", async () => {
  const claimed: string[] = [];
  const w = world({ claim: (_letter, id) => { claimed.push(id); return Promise.resolve(ROW); } });
  assertEquals((await handleRequest(new Request("http://local/", { method: "POST", body: "{}" }), w.deps)).status, 403);
  assertEquals((await call(w.deps, { secret: "wrong" })).status, 403);
  assertEquals((await call(w.deps, { at: new Date(NOW.getTime() - 3_600_000) })).status, 403);
  assertEquals((await call({ ...w.deps, secret: null })).status, 403);
  assertEquals(claimed, []);
  assertEquals(w.sent.length, 0);
});

Deno.test("missing settings don't use up a retry", async () => {
  const claimed: string[] = [];
  const w = world({ config: { apiKey: "re_test", to: null, from: "x" }, claim: (_letter, id) => { claimed.push(id); return Promise.resolve(ROW); } });
  assertEquals((await call(w.deps)).status, 503);
  assertEquals(claimed, []);
});

Deno.test("a report with no photo, order, or details still reads clearly", () => {
  const report = readReport({ ...ROW, issue: "new-kind", details: "  ", photo_path: null, order_id: null, customer_name: "Eve\r\nBcc: x@example.test", customer_email: null })!;
  const mail = buildEmail(report, { apiKey: "k", to: "t@example.test", from: "f@example.test" });
  assertEquals(mail.subject, "Problem report: Something else");
  assertEquals("reply_to" in mail, false);
  assertStringIncludes(mail.text, "They didn't add details.");
  assertStringIncludes(mail.text, "Eve Bcc: x@example.test reported a problem.");
  assertStringIncludes(mail.text, "Photo: None");
});

const NOTE = {
  id: ID, kind: "problem", message: "The map is blank", screen: "/track", photo_path: "u/p.jpg", created_at: "2027-01-08T17:30:00Z",
  name: "Casey Customer", phone: null, email: "casey@example.test",
  context: { version: "1.2.0", build: "31", os: "iOS 26.1", online: false, trail: ["/", "/activity"], errors: ["TypeError: x\nBcc: y@example.test"] },
};

Deno.test("a tester's feedback goes out the same way, under its own key", async () => {
  const asked: [string, string][] = [], done: [string, string | null][] = [];
  const w = world({ claim: (letter, id) => { asked.push([letter, id]); return Promise.resolve(NOTE); }, finish: (letter, _id, error) => { done.push([letter, error]); return Promise.resolve(); } });
  const res = await call(w.deps, { body: { feedback_id: ID, requested_at: Math.floor(NOW.getTime() / 1000) } });
  assertEquals(await res.json(), { ok: true, sent: true });
  assertEquals(asked, [["feedback", ID]]);
  assertEquals(done, [["feedback", null]]);
  assertEquals(new Headers(w.sent[0]!.init.headers).get("Idempotency-Key"), `feedback/${ID}`);
  const mail = JSON.parse(String(w.sent[0]!.init.body));
  assertEquals(mail.subject, "Beta problem: The map is blank");
  assertEquals(mail.reply_to, "casey@example.test");
  for (const part of ["From: Casey Customer", "Screen: /track", "App: 1.2.0 (31)", "Phone: iOS 26.1, offline at the time", "Before that: /, /activity", "TypeError: x Bcc: y@example.test", "picture of the screen"]) assertStringIncludes(mail.text, part);
});

Deno.test("feedback from someone who can't sign in still reads clearly", () => {
  const mail = buildFeedbackEmail(readFeedback({ ...NOTE, kind: "idea", name: null, email: null, photo_path: null, context: null })!, { apiKey: "k", to: "t@example.test", from: "f@example.test" });
  assertEquals("reply_to" in mail, false);
  assertStringIncludes(mail.text, "From: Someone who isn't signed in");
  assertStringIncludes(mail.text, "App: unknown");
  assertEquals(readFeedback({ id: ID }), null);
});
