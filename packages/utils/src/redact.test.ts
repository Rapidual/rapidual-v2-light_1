import { describe, expect, it } from "vitest";
import { redactSensitiveText } from "./redact.ts";

describe("redactSensitiveText", () => {
  it("removes API keys, webhook secrets, client secrets, and card numbers", () => {
    const text = redactSensitiveText(
      "declined sk_test_51SECRET and rk_live_51OTHER whsec_abc pi_123_secret_xyz card 4242424242424242",
    );
    expect(text).not.toContain("sk_test_");
    expect(text).not.toContain("rk_live_");
    expect(text).not.toContain("whsec_");
    expect(text).not.toContain("secret_xyz");
    expect(text).not.toContain("4242424242424242");
    expect(text).toContain("declined");
  });
});
