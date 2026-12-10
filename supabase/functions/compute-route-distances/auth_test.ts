import { assertEquals } from "jsr:@std/assert@1";
import { authorize } from "./auth.ts";

const KEY = "service-role-test-key";

Deno.test("service role is allowed without a user lookup", async () => {
  let lookups = 0;
  const allowed = await authorize(`Bearer ${KEY}`, {
    serviceRoleKey: KEY,
    lookupUser: () => {
      lookups += 1;
      return Promise.resolve(null);
    },
    isAdmin: () => Promise.resolve(false),
  });
  assertEquals(allowed, true);
  assertEquals(lookups, 0);
});

Deno.test("an admin is allowed and anyone else is refused", async () => {
  const admin = await authorize("Bearer user-jwt", {
    serviceRoleKey: KEY,
    lookupUser: () => Promise.resolve({ id: "user-1" }),
    isAdmin: (id) => Promise.resolve(id === "user-1"),
  });
  const member = await authorize("Bearer user-jwt", {
    serviceRoleKey: KEY,
    lookupUser: () => Promise.resolve({ id: "user-2" }),
    isAdmin: () => Promise.resolve(false),
  });
  const anonymous = await authorize(null, {
    serviceRoleKey: KEY,
    lookupUser: () => Promise.resolve(null),
    isAdmin: () => Promise.resolve(true),
  });
  assertEquals(admin, true);
  assertEquals(member, false);
  assertEquals(anonymous, false);
});
