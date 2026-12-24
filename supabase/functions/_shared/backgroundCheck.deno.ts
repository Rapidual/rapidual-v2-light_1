import { assertEquals } from "jsr:@std/assert@1";
import { backgroundCheckProvider } from "./backgroundCheck.ts";

Deno.test("with no provider, a check never starts and never comes back clear", async () => {
  const provider = backgroundCheckProvider();
  assertEquals(provider.connected, false);
  assertEquals((await provider.start({ applicationId: "a", legalName: "A", phone: "9495550100" })).ok, false);
  for (const report of [null, {}, { status: "clear" }, "clear"]) assertEquals(provider.statusFrom(report), "not_started");
});
