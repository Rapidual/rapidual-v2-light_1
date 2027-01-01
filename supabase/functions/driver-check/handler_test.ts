import { assertEquals } from "jsr:@std/assert@1";
import { type CheckrClient, CheckrError, type FoundCheck, type StatusUpdate } from "../_shared/backgroundCheck.ts";
import { type Deps, handleRequest } from "./handler.ts";

const USER = "a5000000-0000-4000-8000-000000000001";
const ADMIN = "a5000000-0000-4000-8000-000000000003";
const found: FoundCheck = { user_id: USER, candidate_id: "candidate01", invitation_id: "invitation1", report_id: null, legal_name: "Ana Applicant", status: "invited" };

const world = (deps: Partial<Deps> = {}, client: Partial<CheckrClient> = {}) => {
  const log: unknown[] = [];
  const invitation = { id: "invitation1", candidateId: "candidate01", status: "pending", url: "https://apply.checkr.com/x", reportId: null };
  const all: Deps = {
    checkr: {
      provider: "checkr",
      createCandidate: (email: string) => { log.push(["candidate", email]); return Promise.resolve("candidate01"); },
      createInvitation: () => { log.push(["invite"]); return Promise.resolve(invitation); },
      invitation: () => Promise.resolve(invitation),
      ...client,
    } as unknown as CheckrClient,
    now: () => new Date(0),
    caller: () => Promise.resolve({ id: ADMIN, isAdmin: true }),
    emailOf: () => Promise.resolve("ana@rapidual.test"),
    claim: () => Promise.resolve({ ok: true, candidate: null }),
    saveIds: (_u, candidate, invite) => { log.push(["save", candidate, invite]); return Promise.resolve(); },
    find: () => Promise.resolve(found),
    save: (u: StatusUpdate) => { log.push(["status", u.status]); return Promise.resolve(); },
    ...deps,
  };
  const post = async (body: unknown) => {
    const res = await handleRequest(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }), all);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };
  return { log, post };
};
const applicant = () => Promise.resolve({ id: USER, isAdmin: false });

Deno.test("an admin starts a check, and each id is saved as it arrives", async () => {
  const { log, post } = world();
  assertEquals((await post({ action: "start", userId: USER })).body, { ok: true });
  assertEquals(log, [["candidate", "ana@rapidual.test"], ["save", "candidate01", null], ["invite"], ["save", "candidate01", "invitation1"]]);
});

Deno.test("a retry reuses the candidate", async () => {
  const { log, post } = world({ claim: () => Promise.resolve({ ok: true, candidate: "candidate01" }) });
  await post({ action: "start", userId: USER });
  assertEquals(log, [["invite"], ["save", "candidate01", "invitation1"]]);
});

Deno.test("an applicant can only open their own page", async () => {
  const seen: string[] = [];
  const { log, post } = world({ caller: applicant, find: (user) => { seen.push(user); return Promise.resolve(found); } });
  assertEquals((await post({ action: "start", userId: USER })).status, 403);
  assertEquals((await post({ action: "refresh", userId: USER })).status, 403);
  assertEquals((await post({ action: "link", userId: ADMIN })).body, { ok: true, url: "https://apply.checkr.com/x" });
  assertEquals(seen, [USER]);
  assertEquals(log, []);
  assertEquals((await world({ caller: () => Promise.resolve(null) }).post({ action: "link" })).status, 401);
});

Deno.test("no link once it's used, and it says what to do instead", async () => {
  assertEquals((await world({ caller: applicant, find: () => Promise.resolve({ ...found, status: "pending" }) }).post({ action: "link" })).body.code, "not_started");
  const used = await world({ caller: applicant }, { invitation: () => Promise.resolve({ id: "invitation1", candidateId: "candidate01", status: "pending", url: null, reportId: null }) }).post({ action: "link" });
  assertEquals(used.body.message, "Open the email Checkr sent you to continue.");
});

Deno.test("nothing reaches Checkr when the database says no, or it isn't connected", async () => {
  const off = world({ claim: () => Promise.resolve({ ok: false, code: "off" }) });
  assertEquals((await off.post({ action: "start", userId: USER })).body.message, "Background checks are off.");
  assertEquals(off.log, []);
  assertEquals((await world({ checkr: null }).post({ action: "start", userId: USER })).status, 503);
  assertEquals((await world({ emailOf: () => Promise.resolve(null) }).post({ action: "start", userId: USER })).body.code, "no_email");
  assertEquals((await world({}, { createCandidate: () => Promise.reject(new CheckrError(null)) }).post({ action: "start", userId: USER })).body.code, "unavailable");
});

Deno.test("refresh saves where the check stands", async () => {
  const { log, post } = world();
  assertEquals((await post({ action: "refresh", userId: USER })).body, { ok: true });
  assertEquals(log, [["status", "invited"]]);
});
