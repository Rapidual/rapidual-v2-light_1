import { describe, expect, it } from "vitest";
import { encodeBase64, hmacSha1, hmacSha256 } from "./crypto.ts";
import {
  parseResendReceipt,
  parseTwilioReceipt,
  verifyResendSignature,
  verifyTwilioSignature,
} from "./webhook.ts";

describe("provider webhook signatures and receipts", () => {
  it("accepts a Twilio signature and rejects a tampered one", async () => {
    const url = "https://example.test/comms-webhook";
    const params = { MessageSid: "SMabc", MessageStatus: "delivered" };
    const token = "twilio-test-token";
    const keys = Object.keys(params).sort();
    let payload = url;
    for (const key of keys) payload += key + params[key as keyof typeof params];
    const signature = encodeBase64(await hmacSha1(token, payload));
    expect(await verifyTwilioSignature({ url, params, signature, authToken: token })).toBe(true);
    expect(await verifyTwilioSignature({ url, params, signature: "nope", authToken: token })).toBe(false);
    expect(await verifyTwilioSignature({ url, params, signature, authToken: null })).toBe(false);
  });

  it("maps Twilio delivery, failure, and opt-out statuses", () => {
    expect(parseTwilioReceipt({ MessageSid: "SM1", MessageStatus: "delivered" })?.eventType).toBe("delivered");
    expect(parseTwilioReceipt({ MessageSid: "SM1", MessageStatus: "undelivered", ErrorCode: "30003" })?.eventType).toBe("failed");
    const stop = parseTwilioReceipt({ MessageSid: "SM1", MessageStatus: "failed", ErrorCode: "21610" });
    expect(stop?.eventType).toBe("unsubscribed");
    expect(stop?.deactivateSms).toBe(true);
  });

  it("accepts a Resend Svix signature inside the time window", async () => {
    const secretBytes = new TextEncoder().encode("resend-test-secret-bytes-32ch");
    const secret = `whsec_${encodeBase64(secretBytes)}`;
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "re_123" } });
    const now = new Date("2026-12-26T18:00:00Z");
    const ts = String(Math.floor(now.getTime() / 1000));
    const id = "msg_1";
    const signature = `v1,${encodeBase64(await hmacSha256(secretBytes, `${id}.${ts}.${body}`))}`;
    expect(await verifyResendSignature({
      body, svixId: id, svixTimestamp: ts, svixSignature: signature, secret, now,
    })).toBe(true);
    expect(await verifyResendSignature({
      body, svixId: id, svixTimestamp: ts, svixSignature: "v1,aaaa", secret, now,
    })).toBe(false);
    expect(await verifyResendSignature({
      body, svixId: id, svixTimestamp: String(Number(ts) - 10_000), svixSignature: signature, secret, now,
    })).toBe(false);
  });

  it("records Resend bounces and complaints as email opt-outs", () => {
    const bounce = parseResendReceipt({ type: "email.bounced", data: { email_id: "re_9" } });
    expect(bounce?.eventType).toBe("bounced");
    expect(bounce?.deactivateEmail).toBe(true);
    const delivered = parseResendReceipt({ type: "email.delivered", data: { email_id: "re_9" } });
    expect(delivered?.eventType).toBe("delivered");
    expect(delivered?.deactivateEmail).toBe(false);
  });
});
