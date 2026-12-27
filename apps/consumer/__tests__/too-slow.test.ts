import { authProblem } from "@/lib/authErrors";
import { OFFLINE, saidWhy, TOO_SLOW } from "@/lib/saidWhy";
import { limitFor } from "@/lib/steadyFetch";

it("tells slow from offline, signing in or saving", () => {
  const slow = { name: "AuthRetryableFetchError", message: "Network request timed out", status: 0 }, gone = { name: "AuthRetryableFetchError", message: "Network request failed", status: 0 };
  expect(authProblem(slow)).toBe(TOO_SLOW);
  expect(authProblem(gone)).toBe(OFFLINE);
  expect(saidWhy(new TypeError("Network request timed out"))).toBe(TOO_SLOW);
  expect(saidWhy(new TypeError("Network request failed"))).toBe(OFFLINE);
});

it("waits longer for a sign-in than for a list", () => {
  expect(limitFor("https://x.test/auth/v1/token?grant_type=password")).toBeGreaterThan(limitFor("https://x.test/rest/v1/orders"));
});
