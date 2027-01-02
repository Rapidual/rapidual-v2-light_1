import { describe, expect, it, vi } from "vitest";
import { initSentry, scrubBreadcrumb, scrubSentryEvent, sentryRelease, shouldInitSentry, type SentryEventLike } from "./monitoring.ts";

const RELEASE = { environment: "preview", release: "com.rapidual.consumer@0.1.0+12", dist: "12" };

describe("shouldInitSentry", () => {
  it("skips init when the DSN is missing or blank", () => {
    const start = vi.fn();
    for (const dsn of [undefined, null, "", "   "]) {
      expect(shouldInitSentry(dsn)).toBe(false);
      expect(initSentry({ dsn, ...RELEASE, start })).toBe(false);
    }
    expect(start).not.toHaveBeenCalled();
  });
});

describe("initSentry", () => {
  it("starts only with a DSN and beforeSend strips emails, addresses, and tokens", () => {
    const start = vi.fn();
    const dsn = " https://public@o0.ingest.sentry.io/1 ";
    expect(initSentry({ dsn, ...RELEASE, start })).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);

    const options = start.mock.calls[0]?.[0];
    expect(options.dsn).toBe(dsn.trim());
    expect(options.environment).toBe("preview");
    expect(options.release).toBe("com.rapidual.consumer@0.1.0+12");
    expect(options.dist).toBe("12");
    expect(options.sendDefaultPii).toBe(false);
    expect(options.tracesSampleRate).toBe(0);
    expect(options.replaysSessionSampleRate).toBe(0);
    expect(options.replaysOnErrorSampleRate).toBe(0);
    expect(options.integrations([{ name: "MobileReplay" }, { name: "Replay" }, { name: "InboundFilters" }])).toEqual([
      { name: "InboundFilters" },
    ]);

    const event: SentryEventLike = {
      message: "failed for ada@rapidual.app with Bearer sk_live_abc123 at 203.0.113.8",
      user: { id: "user_1", email: "ada@rapidual.app", ip_address: "203.0.113.8", username: "ada" },
      request: {
        url: "https://api.example/pay?token=supersecret",
        headers: { Authorization: "Bearer eyJaaaaaaaa.bbbbbbbb.cccccccc", Cookie: "session=abc" },
        cookies: { session: "abc" },
        data: { address: "123 Harbor Blvd", token: "tok_123", note: "ok" },
      },
      extra: { email: "ada@rapidual.app", note: "ship to 1 Main St" },
      exception: { values: [{ type: "Error", value: "customer ada@rapidual.app" }] },
    };

    const scrubbed = options.beforeSend(event);
    const serialized = JSON.stringify(scrubbed);

    expect(scrubbed.user).toEqual({ id: "user_1" });
    expect(scrubbed.request).not.toHaveProperty("cookies");
    expect(scrubbed.request?.headers).toEqual({});
    expect(scrubbed.request?.data).toEqual({ note: "ok" });
    expect(scrubbed.extra).toEqual({ note: "ship to [address]" });
    expect(scrubbed.exception?.values?.[0]?.value).toBe("customer [email]");
    expect(scrubbed.message).not.toContain("ada@rapidual.app");
    expect(scrubbed.message).not.toContain("sk_live");
    expect(scrubbed.message).not.toContain("203.0.113.8");
    expect(serialized).not.toContain("ada@rapidual.app");
    expect(serialized).not.toContain("supersecret");
    expect(serialized).not.toContain("Harbor");
    expect(serialized).not.toContain("tok_123");
    expect(serialized).not.toContain("eyJaaaaaaaa");
  });

  it("leaves an ordinary error message intact", () => {
    const event = { message: "Card was declined", user: { id: "user_1" } };
    expect(scrubSentryEvent(event)).toEqual(event);
  });

  it("redacts phones, coordinates, Stripe ids, client secrets, and secret headers", () => {
    const payload: SentryEventLike = {
      message:
        "charge failed for ada@rapidual.app at +1 (949) 555-0142, 33.6846, -117.8265, 123 Harbor Blvd",
      user: { id: "user_1", phone: "949-555-0100" },
      request: {
        headers: {
          "stripe-signature": "t=1492774577,v1=abcsecret",
          "x-push-secret": "push-secret-value",
          Authorization: "Bearer sk_live_abc123xyz",
          "X-Api-Key": "ak_live_should_not_leak",
          "Content-Type": "application/json",
        },
        data: {
          phone: "949-555-0199",
          lat: 33.6846,
          lng: -117.8265,
          note: "customer cus_NffrFeUfNV2Hib paid with pm_1Nabcdefg123",
        },
      },
      extra: {
        clientSecret: "pi_3Nabcdefg123_secret_hiddenvalue",
        paymentIntent: "pi_3Nabcdefg123",
        setupIntent: "seti_1Nabcdefg123",
        charge: "ch_3Nabcdefg123",
        eventId: "evt_1Nabcdefg123",
        where: "lat: 33.6846 lng: -117.8265",
      },
    };

    const scrubbed = scrubSentryEvent(payload);
    const serialized = JSON.stringify(scrubbed);

    expect(scrubbed.user).toEqual({ id: "user_1" });
    expect(scrubbed.request?.headers).toEqual({ "Content-Type": "application/json" });
    expect(scrubbed.request?.data).toEqual({
      note: "customer [token] paid with [token]",
    });
    expect(scrubbed.extra).toEqual({
      paymentIntent: "[token]",
      setupIntent: "[token]",
      charge: "[token]",
      eventId: "[token]",
      where: "[coordinates] [coordinates]",
    });
    expect(scrubbed.message).toBe("charge failed for [email] at [phone], [coordinates], [address]");
    expect(serialized).not.toContain("ada@rapidual.app");
    expect(serialized).not.toContain("949");
    expect(serialized).not.toContain("33.6846");
    expect(serialized).not.toContain("117.8265");
    expect(serialized).not.toContain("Harbor");
    expect(serialized).not.toContain("cus_Nffr");
    expect(serialized).not.toContain("pm_1N");
    expect(serialized).not.toContain("pi_3N");
    expect(serialized).not.toContain("seti_");
    expect(serialized).not.toContain("ch_3N");
    expect(serialized).not.toContain("evt_1N");
    expect(serialized).not.toContain("_secret_");
    expect(serialized).not.toContain("abcsecret");
    expect(serialized).not.toContain("push-secret");
    expect(serialized).not.toContain("sk_live");
    expect(serialized).not.toContain("ak_live");
  });
});

describe("what has no business in a crash report", () => {
  const said = (message: string) => scrubSentryEvent({ message }).message;

  it("takes out cards, and leaves a long number that isn't one", () => {
    expect(said("card 4242 4242 4242 4242 declined")).toBe("card [card] declined");
    expect(said("5555-5555-5555-4444")).toBe("[card]");
    expect(said("Visa ending in 4242, or •••• 4242")).toBe("Visa [card], or [card]");
    expect(said("trace 1234567890123456")).toBe("trace 1234567890123456");
  });

  it("takes out a phone number with no dashes, and a whole address", () => {
    expect(said("text 7145550100 or 17145550100")).toBe("text [phone] or [phone]");
    expect(said("no route to 21 Bayshore Cir, Newport Beach, CA 92660")).toBe("no route to [address], [address]");
    expect(said("6775 Quail Hill Pkwy")).toBe("[address]");
  });

  it("keeps where a request went, and not what it asked", () => {
    expect(said("GET https://db.example/rest/v1/addresses?line1=eq.100%20Bayview%20Dr failed")).toBe("GET https://db.example/rest/v1/addresses failed");
  });

  it("drops a phone's own name, which is often its owner's", () => {
    expect(scrubSentryEvent({ contexts: { device: { name: "Nora's iPhone", model: "iPhone18,1" }, os: { name: "iOS" } }, server_name: "nora-mac" })).toEqual({ contexts: { device: { model: "iPhone18,1" }, os: { name: "iOS" } } });
  });

  it("cleans what led up to a crash, and drops what was printed or tapped", () => {
    expect(scrubBreadcrumb({ category: "fetch", data: { url: "https://db.example/orders?user=eq.1", status_code: 200, "http.query": "user=eq.1" } })).toEqual({ category: "fetch", data: { url: "https://db.example/orders", status_code: 200 } });
    for (const category of ["console", "touch", "ui.click"]) expect(scrubBreadcrumb({ category, message: "Nora" })).toBeNull();
  });
});

describe("sentryRelease", () => {
  it("builds release and dist from the app version and build number", () => {
    expect(
      sentryRelease({
        appId: "com.rapidual.driver",
        version: "0.1.0",
        build: "44",
        environment: "production",
      }),
    ).toEqual({
      release: "com.rapidual.driver@0.1.0+44",
      dist: "44",
      environment: "production",
    });
  });

  it("falls back when the native build number is missing", () => {
    expect(sentryRelease({ version: "0.1.0", environment: "  " })).toEqual({
      release: "0.1.0+0",
      dist: "0",
      environment: "development",
    });
  });
});
