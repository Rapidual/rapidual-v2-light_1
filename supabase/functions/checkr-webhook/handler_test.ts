import { assertEquals } from "jsr:@std/assert@1";
import { type CheckrClient, CheckrError, type StatusUpdate } from "../_shared/backgroundCheck.ts";
import { signBody } from "../_shared/signedJob.ts";
import { type Deps, handleRequest } from "./handler.ts";

const KEY = "webhook-key";
const found = { user_id: "u1", candidate_id: "candidate01", invitation_id: "invitation1", report_id: null, legal_name: "Ana Applicant", status: "pending" };
const world = (over: Partial<CheckrClient> = {}, deps: Partial<Deps> = {}) => {
  const saved: StatusUpdate[] = [];
  const client = {
    provider: "checkr",
    report: () => Promise.resolve({ id: "report0001", candidateId: "candidate01", createdAt: null, status: "complete", result: "consider", adjudication: null, canceledParts: false, hasDrivingRecord: true }),
    invitation: () => Promise.resolve({ id: "invitation1", candidateId: "candidate01", status: "expired", url: null, reportId: null }),
    candidateName: () => Promise.resolve({ first: "Ana", last: "Applicant" }),
    ...over,
  } as unknown as CheckrClient;
  const all: Deps = { checkr: { client, webhookKey: KEY }, now: () => new Date(0), find: (id) => Promise.resolve(id === "candidate01" ? found : null), save: (u) => { saved.push(u); return Promise.resolve(); }, ...deps };
  const post = async (event: unknown, signature?: string) => {
    const body = JSON.stringify(event);
    return await handleRequest(new Request("https://x.test", { method: "POST", body, headers: { "x-checkr-signature": signature ?? await signBody(body, KEY) } }), all);
  };
  return { saved, post };
};
const event = (object: Record<string, unknown>, type = "report.completed") => ({ id: "e", object: "event", type, data: { object } });

Deno.test("saves what Checkr says now, not what the event claims", async () => {
  const { saved, post } = world();
  // The event says clear. Checkr says there is something to look at.
  assertEquals((await post(event({ id: "report0001", object: "report", candidate_id: "candidate01", status: "complete", result: "clear" }))).status, 200);
  assertEquals(saved.map((s) => [s.user, s.status]), [["u1", "review"]]);
  assertEquals((await post(event({ id: "invitation1", object: "invitation", candidate_id: "candidate01" }, "invitation.expired"))).status, 200);
  assertEquals(saved[1]?.status, "canceled");
});

Deno.test("an unsigned or forged event changes nothing", async () => {
  const { saved, post } = world();
  assertEquals((await post(event({ id: "report0001", object: "report", candidate_id: "candidate01" }), "0".repeat(64))).status, 403);
  assertEquals(saved, []);
});

Deno.test("ignores people it doesn't know, old invitations, and events it doesn't use", async () => {
  const { saved, post } = world({ report: () => Promise.resolve({ id: "report0009", candidateId: "candidate99", createdAt: null, status: "complete", result: "clear", adjudication: null, canceledParts: false, hasDrivingRecord: true }) });
  for (const object of [{ id: "report0009", object: "report" }, { id: "invitation0", object: "invitation", candidate_id: "candidate01" }, { id: "candidate01", object: "candidate" }, {}]) {
    assertEquals(await (await post(event(object))).json(), { ok: true, ignored: true });
  }
  assertEquals(saved, []);
});

Deno.test("asks Checkr to try again when something is down", async () => {
  const object = { id: "report0001", object: "report", candidate_id: "candidate01" };
  assertEquals((await world({ report: () => Promise.reject(new CheckrError(500)) }).post(event(object))).status, 502);
  assertEquals((await world({}, { save: () => Promise.reject(new Error("down")) }).post(event(object))).status, 502);
  assertEquals((await world({}, { checkr: null }).post(event(object))).status, 503);
});
