import { pushBodySignature, secretsMatch } from "./pushPlan.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)}`);
}

Deno.test("the push signature matches pgcrypto and does not echo the secret", async () => {
  const signature = await pushBodySignature("key", "hello");
  assertEquals(signature, "9307b3b915efb5171ff14d8cb55fbcc798c6c0ef1456d66ded1a6aa723a58b7b");
  assertEquals(signature.includes("key"), false);
  assertEquals(secretsMatch(signature, await pushBodySignature("key", "hello")), true);
  assertEquals(secretsMatch(signature, await pushBodySignature("other", "hello")), false);
  assertEquals(secretsMatch(null, signature), false);
});
