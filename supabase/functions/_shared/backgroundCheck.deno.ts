import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { checkrClient, checkrConfig, CheckrError, type CheckrReport, readCheck, sameName, signedByCheckr, statusFromInvitation, statusFromReport } from "./backgroundCheck.ts";
import { signBody } from "./signedJob.ts";

const report = (over: Partial<CheckrReport> = {}): CheckrReport => ({ id: "report0001", candidateId: "candidate01", createdAt: null, status: "complete", result: "clear", adjudication: null, canceledParts: false, hasDrivingRecord: true, ...over });

Deno.test("clear takes a finished report, a driving record, and nothing canceled or found", () => {
  assertEquals(statusFromReport(report()), "clear");
  assertEquals(statusFromReport(report({ status: "pending", result: null })), "pending");
  assertEquals(statusFromReport(report({ status: "suspended", result: null })), "suspended");
  assertEquals(statusFromReport(report({ status: "canceled", result: null })), "canceled");
  assertEquals(statusFromReport(report({ status: "dispute" })), "review");
  assertEquals(statusFromReport(report({ result: "consider" })), "review");
  assertEquals(statusFromReport(report({ canceledParts: true })), "incomplete");
  assertEquals(statusFromReport(report({ hasDrivingRecord: false })), "incomplete");
  for (const odd of [{ result: null }, { status: "something_new" }, { status: null }, { status: null, result: "clear" }]) assertEquals(statusFromReport(report(odd)), "review");
});

Deno.test("a person's decision on Checkr counts, but never replaces the driving record", () => {
  assertEquals(statusFromReport(report({ result: "consider", adjudication: "engaged" })), "clear");
  assertEquals(statusFromReport(report({ adjudication: "engaged", hasDrivingRecord: false })), "incomplete");
  assertEquals(statusFromReport(report({ result: "consider", adjudication: "pre_adverse_action" })), "review");
  assertEquals(statusFromReport(report({ result: "consider", adjudication: "post_adverse_action" })), "not_cleared");
  assertEquals([statusFromInvitation({ status: "pending" }), statusFromInvitation({ status: "completed" }), statusFromInvitation({ status: "expired" })], ["invited", "pending", "canceled"]);
});

Deno.test("the person checked has to be the person who applied", () => {
  assertEquals(sameName("Ana María López-Cruz", { first: "Ana", last: "Lopez Cruz" }), true);
  assertEquals(sameName("John Q. Smith Jr.", { first: "JOHN", last: "Smith Jr" }), true);
  assertEquals(sameName("Ana Applicant", { first: "Ben", last: "Applicant" }), false);
  assertEquals(sameName("Ana Applicant", { first: "Ana", last: "Other" }), false);
  assertEquals(sameName("Ana Applicant", { first: "", last: "" }), false);
});

Deno.test("nothing is live unless it says so", () => {
  const env = (o: Record<string, string>) => checkrConfig((k) => o[k]);
  assertEquals(env({}), null);
  assertEquals(env({ CHECKR_API_KEY: "k" }), null);
  assertEquals(env({ CHECKR_API_KEY: "k", CHECKR_PACKAGE: "p" })?.provider, "checkr-test");
  assertEquals(env({ CHECKR_API_KEY: "k", CHECKR_PACKAGE: "p", CHECKR_LIVE: "true", CHECKR_WEBHOOK_KEY: "w" }), { provider: "checkr", apiKey: "k", webhookKey: "w", package: "p" });
});

const config = { provider: "checkr-test", apiKey: "key", webhookKey: "key", package: "driver_pro" } as const;
const answering = (answers: Record<string, unknown>, sent: { url: string; body: unknown }[] = []) => checkrClient(config, ((url: string, init?: RequestInit) => {
  sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
  const path = new URL(url).pathname.replace("/v1", "");
  return Promise.resolve(path in answers ? Response.json(answers[path]) : new Response("Ana typed 123-45-6789", { status: 422 }));
}) as typeof fetch);

Deno.test("sends Checkr an email, a state, and our id. Nothing else about the person.", async () => {
  const sent: { url: string; body: unknown }[] = [];
  const checkr = answering({ "/candidates": { id: "candidate01" }, "/invitations": { id: "invitation1", candidate_id: "candidate01", status: "pending", invitation_url: "https://apply.checkr.com/invite/x" } }, sent);
  assertEquals(await checkr.createCandidate("ana@rapidual.test", "app-1"), "candidate01");
  assertEquals((await checkr.createInvitation("candidate01")).url, "https://apply.checkr.com/invite/x");
  const work = [{ country: "US", state: "CA" }];
  assertEquals(sent, [
    { url: "https://api.checkr-staging.com/v1/candidates", body: { email: "ana@rapidual.test", custom_id: "app-1", work_locations: work } },
    { url: "https://api.checkr-staging.com/v1/invitations", body: { candidate_id: "candidate01", package: "driver_pro", work_locations: work } },
  ]);
});

Deno.test("never sends an applicant anywhere but Checkr, and never repeats Checkr's error text", async () => {
  for (const url of ["https://checkr.com.evil.example/x", "http://apply.checkr.com/x", "https://user@apply.checkr.com/x", "javascript:alert(1)", null]) {
    const checkr = answering({ "/invitations/invitation1": { id: "invitation1", candidate_id: "candidate01", status: "pending", invitation_url: url } });
    assertEquals((await checkr.invitation("invitation1")).url, null);
  }
  const error = await assertRejects(() => answering({}).report("report0001"), CheckrError);
  assertEquals(error.message, "Checkr returned 422");
  await assertRejects(() => answering({}).report("../candidates"), CheckrError);
});

const check = { user_id: "u", candidate_id: "candidate01", invitation_id: "invitation1", report_id: null, legal_name: "Ana Applicant", status: "pending" };
const now = () => new Date("2027-01-05T18:00:00Z");
Deno.test("reads the status, checks the name, and refuses someone else's report", async () => {
  const raw = { id: "report0001", candidate_id: "candidate01", status: "complete", result: "clear", motor_vehicle_report_id: "mvr0000001", created_at: "2027-01-05T17:00:00Z" };
  const candidate = (first: string) => ({ "/reports/report0001": raw, "/candidates/candidate01": { id: "candidate01", first_name: first, last_name: "Applicant" } });
  assertEquals((await readCheck(answering(candidate("Ana")), check, { report: "report0001" }, now))?.status, "clear");
  assertEquals((await readCheck(answering(candidate("Ben")), check, { report: "report0001" }, now))?.status, "name_mismatch");
  assertEquals(await readCheck(answering({ "/reports/report0001": { ...raw, candidate_id: "candidate99" } }), check, { report: "report0001" }, now), null);
  // An invitation that already has a report leads to it.
  assertEquals((await readCheck(answering({ ...candidate("Ana"), "/invitations/invitation1": { id: "invitation1", candidate_id: "candidate01", status: "completed", report_id: "report0001" } }), check, { invitation: "invitation1" }, now))?.reportId, "report0001");
});

Deno.test("a signature covers the exact bytes", async () => {
  const body = '{"type":"report.completed"}';
  const good = await signBody(body, "key");
  assertEquals(await signedByCheckr(body, good, "key"), true);
  for (const [b, s, k] of [[body + " ", good, "key"], [body, good, "other"], [body, null, "key"], [body, "", "key"]] as const) assertEquals(await signedByCheckr(b, s, k), false);
});
