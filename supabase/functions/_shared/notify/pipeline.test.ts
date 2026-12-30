import { describe, expect, it } from "vitest";
import { SUPPORT_EMAIL } from "../../../../packages/shared/src/support.ts";
import { DryRunApnsAdapter } from "./adapters/apns.ts";
import { DryRunEmailAdapter, ResendEmailAdapter } from "./adapters/email.ts";
import { renderNotice } from "./copy.ts";
import { readNotifyFlags } from "./flag.ts";
import { DatabaseIdempotencyStore, MemoryIdempotencyStore } from "./idempotency.ts";
import { dispatchNotice } from "./pipeline.ts";
import { selectEmailAdapter, selectPushAdapter } from "./providers.ts";
import type { NotifyRequest } from "./types.ts";

const ORDER = "a4600000-0000-4000-8000-00000000ab12";
const USER = "b4600000-0000-4000-8000-000000000001";
const CLAIM = "c4600000-0000-4000-8000-000000000002";

function envOf(values: Record<string, string>) {
  return { get: (name: string) => values[name] };
}

function world(over: { flags?: ReturnType<typeof readNotifyFlags>; tokens?: string[]; held?: Partial<Record<"push" | "email", string>> } = {}) {
  const store = new MemoryIdempotencyStore();
  const push = new DryRunApnsAdapter();
  const email = new DryRunEmailAdapter();
  return {
    store, push, email,
    deps: {
      flags: over.flags ?? { enabled: true, push: true, email: true },
      store,
      push,
      email,
      from: "Rapidual <hello@example.test>",
      escalateTo: null,
      tokensFor: async () => over.tokens ?? ["aa".repeat(32)],
      heldFor: async (_event: string, channel: "push" | "email") => over.held?.[channel] ?? null,
    },
  };
}

const confirmed: NotifyRequest = {
  event: "order.confirmed",
  subjectId: ORDER,
  facts: { orderId: ORDER, userId: USER, customerEmail: "casey@example.test", customerName: "Casey Customer", bagCount: 2, serviceDate: "2027-01-08" },
};

describe("notify flags", () => {
  it("stay off when the row is missing", () => {
    expect(readNotifyFlags(null)).toEqual({ enabled: false, push: false, email: false });
    expect(readNotifyFlags({ enabled: false, push: true, email: true })).toEqual({ enabled: false, push: false, email: false });
  });

  it("need each channel on after the master switch", () => {
    expect(readNotifyFlags({ enabled: true })).toEqual({ enabled: true, push: false, email: false });
    expect(readNotifyFlags({ enabled: true, push: true, email: true })).toEqual({ enabled: true, push: true, email: true });
  });
});

describe("provider selection", () => {
  it("uses dry-run adapters when keys are missing or CI asks", () => {
    expect(selectPushAdapter(envOf({}), fetch, () => new Date()).name).toBe("apns-dry-run");
    expect(selectEmailAdapter(envOf({}), fetch).name).toBe("email-dry-run");
    expect(selectPushAdapter(envOf({ NOTIFY_DRY_RUN: "1", APNS_TEAM_ID: "T", APNS_KEY_ID: "K", APNS_PRIVATE_KEY: "x" }), fetch, () => new Date()).name).toBe("apns-dry-run");
    expect(selectEmailAdapter(envOf({ NOTIFY_DRY_RUN: "true", RESEND_API_KEY: "re_test" }), fetch).name).toBe("email-dry-run");
  });

  it("selects Resend when the key is present and dry-run is off", () => {
    expect(selectEmailAdapter(envOf({ RESEND_API_KEY: "re_test" }), fetch).name).toBe("resend");
  });
});

describe("one message, once", () => {
  it("stays quiet about what the app already sends, and still emails", async () => {
    const w = world({ held: { push: "the app already sends this" } });
    const result = await dispatchNotice(w.deps, confirmed);
    expect(result.channels.map((c) => c.skipped)).toEqual(["the app already sends this", null]);
    expect(w.push.sent).toHaveLength(0);
    expect(w.email.sent).toHaveLength(1);
    // Held isn't sent. If the switch changes, it can still go.
    expect(w.store.has(`txn:order.confirmed:${ORDER}:push`)).toBe(false);
  });

  it("remembers in the database, so a restart doesn't send it again", async () => {
    const rows = new Set<string>();
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const key = String(args.p_key);
      if (name === "release_txn_notice") { rows.delete(key); return { data: null, error: null }; }
      const first = !rows.has(key); rows.add(key);
      return { data: first, error: null };
    };
    const w = world();
    const first = await dispatchNotice({ ...w.deps, store: new DatabaseIdempotencyStore(rpc) }, confirmed);
    const again = await dispatchNotice({ ...w.deps, store: new DatabaseIdempotencyStore(rpc) }, confirmed);
    expect([first.deduped, again.deduped]).toEqual([false, true]);
    expect([w.push.sent.length, w.email.sent.length]).toEqual([1, 1]);
  });

  it("doesn't send when the database can't say", async () => {
    const w = world(), down = new DatabaseIdempotencyStore(async () => ({ data: null, error: { message: "down" } }));
    await expect(dispatchNotice({ ...w.deps, store: down }, confirmed)).rejects.toThrow("claim_txn_notice");
    expect(w.push.sent).toHaveLength(0);
  });
});

describe("pipeline", () => {
  it("sends nothing while the flag is off", async () => {
    const w = world({ flags: { enabled: false, push: false, email: false } });
    const result = await dispatchNotice(w.deps, confirmed);
    expect(result.enabled).toBe(false);
    expect(w.push.sent).toHaveLength(0);
    expect(w.email.sent).toHaveLength(0);
  });

  it("sends each event once on push and email", async () => {
    const w = world();
    const events: NotifyRequest[] = [
      confirmed,
      { event: "driver.en_route", subjectId: ORDER, facts: { ...confirmed.facts, driverName: "Alex Driver", arrivalWindow: "around 4:20 PM" } },
      { event: "laundry.checked_in", subjectId: ORDER, facts: confirmed.facts },
      { event: "laundry.out_for_return", subjectId: ORDER, facts: confirmed.facts },
      { event: "laundry.feedback_48h", subjectId: ORDER, facts: confirmed.facts },
    ];
    for (const event of events) {
      const first = await dispatchNotice(w.deps, event);
      expect(first.channels.find((c) => c.channel === "push")?.result?.ok).toBe(true);
      expect(first.channels.find((c) => c.channel === "email")?.result?.ok).toBe(true);
      const second = await dispatchNotice(w.deps, event);
      expect(second.channels.find((c) => c.channel === "push")?.skipped).toBe("already sent");
      expect(second.channels.find((c) => c.channel === "email")?.skipped).toBe("already sent");
    }
    expect(w.push.sent).toHaveLength(5);
    expect(w.email.sent).toHaveLength(5);
    expect(w.email.sent[0]?.to).toBe("casey@example.test");
    expect(w.push.sent[0]?.title).toBe("Pickup confirmed");
  });

  it("escalates a problem report to the support address and skips push", async () => {
    const w = world();
    const result = await dispatchNotice(w.deps, {
      event: "report.escalated",
      subjectId: CLAIM,
      facts: { claimId: CLAIM, orderId: ORDER, customerEmail: "casey@example.test", customerName: "Casey Customer", issue: "damage", details: "Torn sleeve." },
    });
    expect(result.channels.find((c) => c.channel === "push")?.skipped).toBe("escalations are email");
    expect(w.push.sent).toHaveLength(0);
    expect(w.email.sent).toHaveLength(1);
    expect(w.email.sent[0]?.to).toBe(SUPPORT_EMAIL);
    expect(w.email.sent[0]?.replyTo).toBe("casey@example.test");
    expect(w.email.sent[0]?.text).toContain("Torn sleeve.");
    expect(w.email.sent[0]?.text).toContain("email-problem-report");
  });

  it("releases the claim when the provider fails so a retry can send", async () => {
    const w = world();
    w.deps.email = {
      name: "resend",
      send: async () => ({ ok: false, dryRun: false, provider: "resend", detail: "email provider returned 500" }),
    };
    const first = await dispatchNotice(w.deps, confirmed);
    expect(first.channels.find((c) => c.channel === "email")?.result?.ok).toBe(false);
    w.deps.email = w.email;
    const second = await dispatchNotice(w.deps, confirmed);
    expect(second.channels.find((c) => c.channel === "email")?.result?.ok).toBe(true);
    expect(w.email.sent).toHaveLength(1);
  });
});

describe("copy", () => {
  it("keeps the 48-hour check pointed at rating, and names WashHQ check-in", () => {
    const feedback = renderNotice({ event: "laundry.feedback_48h", subjectId: ORDER, facts: confirmed.facts }, "from@example.test");
    expect(feedback.url).toBe(`/rate/${ORDER}`);
    const checked = renderNotice({ event: "laundry.checked_in", subjectId: ORDER, facts: confirmed.facts }, "from@example.test");
    expect(checked.title).toBe("Your bags are at WashHQ");
  });
});

describe("Resend adapter", () => {
  it("posts the same idempotency key email-problem-report uses", async () => {
    const calls: { url: string; headers: Headers; body: string }[] = [];
    const adapter = new ResendEmailAdapter("re_test", (url, init) => {
      calls.push({ url: String(url), headers: new Headers(init.headers), body: String(init.body) });
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    const result = await adapter.send({
      to: "casey@example.test", from: "Rapidual <hello@example.test>", subject: "Hi", text: "Body", idempotencyKey: "txn:order.confirmed:x:email",
    });
    expect(result.ok).toBe(true);
    expect(calls[0]?.url).toBe("https://api.resend.com/emails");
    expect(calls[0]?.headers.get("Idempotency-Key")).toBe("txn:order.confirmed:x:email");
    expect(JSON.parse(calls[0]!.body).to).toEqual(["casey@example.test"]);
  });
});
