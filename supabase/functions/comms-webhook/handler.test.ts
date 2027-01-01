import { describe, expect, it } from "vitest";
import { encodeBase64, hmacSha1, hmacSha256 } from "../../../packages/notifications/src/crypto.ts";
import { handleWebhook, type WebhookDeps } from "./handler.ts";
import type { NormalizedReceipt } from "../../../packages/notifications/src/index.ts";

const NOW = new Date("2026-12-26T18:00:00Z");

function world(): { deps: WebhookDeps; recorded: NormalizedReceipt[] } {
  const recorded: NormalizedReceipt[] = [];
  return {
    recorded,
    deps: {
      now: () => NOW,
      twilioAuthToken: "twilio-test-token",
      twilioWebhookUrl: "https://example.test/comms-webhook",
      resendSecret: `whsec_${encodeBase64(new TextEncoder().encode("resend-test-secret-bytes-32ch"))}`,
      record: async (receipt) => { recorded.push(receipt); },
    },
  };
}

describe("comms-webhook", () => {
  it("rejects a Twilio callback with a bad signature", async () => {
    const { deps, recorded } = world();
    const body = "MessageSid=SM1&MessageStatus=delivered";
    const response = await handleWebhook(new Request("https://example.test/comms-webhook", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": "nope" },
      body,
    }), deps);
    expect(response.status).toBe(403);
    expect(recorded).toEqual([]);
  });

  it("records a signed Twilio delivery receipt", async () => {
    const { deps, recorded } = world();
    const params = { MessageSid: "SM1", MessageStatus: "delivered" };
    const body = new URLSearchParams(params).toString();
    const keys = Object.keys(params).sort();
    let payload = deps.twilioWebhookUrl!;
    for (const key of keys) payload += key + params[key as keyof typeof params];
    const signature = encodeBase64(await hmacSha1(deps.twilioAuthToken!, payload));
    const response = await handleWebhook(new Request("https://example.test/comms-webhook", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
      body,
    }), deps);
    expect(response.status).toBe(200);
    expect(recorded[0]?.eventType).toBe("delivered");
  });

  it("records a signed Resend bounce", async () => {
    const { deps, recorded } = world();
    const body = JSON.stringify({ type: "email.bounced", data: { email_id: "re_9" } });
    const ts = String(Math.floor(NOW.getTime() / 1000));
    const id = "msg_9";
    const secretBytes = new TextEncoder().encode("resend-test-secret-bytes-32ch");
    const signature = `v1,${encodeBase64(await hmacSha256(secretBytes, `${id}.${ts}.${body}`))}`;
    const response = await handleWebhook(new Request("https://example.test/comms-webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "svix-id": id,
        "svix-timestamp": ts,
        "svix-signature": signature,
      },
      body,
    }), deps);
    expect(response.status).toBe(200);
    expect(recorded[0]?.eventType).toBe("bounced");
    expect(recorded[0]?.deactivateEmail).toBe(true);
  });
});
