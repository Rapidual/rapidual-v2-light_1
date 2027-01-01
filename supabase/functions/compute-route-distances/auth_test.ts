import { authorize, signBody } from "./auth.ts";

const NOW = new Date("2026-12-24T07:30:00Z");
const SECRET = "test-only-not-a-secret";
const body = (at: number) => JSON.stringify({ requested_at: at });
const fresh = body(NOW.getTime() / 1000 - 5);

const deps = (over: Partial<Parameters<typeof authorize>[1]> = {}): Parameters<typeof authorize>[1] => ({
  secret: SECRET,
  now: NOW,
  lookupUser: (authorization) => Promise.resolve(authorization === "Bearer admin" ? { id: "admin" } : authorization === "Bearer member" ? { id: "member" } : null),
  isAdmin: (id) => Promise.resolve(id === "admin"),
  ...over,
});
const expect = async (got: Promise<boolean>, want: boolean) => {
  const value = await got;
  if (value !== want) throw new Error(`expected ${want}, got ${value}`);
};
const signed = async (text: string, secret = SECRET) => ({ authorization: null, signature: await signBody(text, secret), body: text });

Deno.test("the nightly job is allowed by its signature", async () => {
  await expect(authorize(await signed(fresh), deps()), true);
});
Deno.test("a wrong secret, a changed body, and an old request are refused", async () => {
  await expect(authorize(await signed(fresh, "other"), deps()), false);
  await expect(authorize({ ...(await signed(fresh)), body: body(NOW.getTime() / 1000 - 6) }, deps()), false);
  await expect(authorize(await signed(body(NOW.getTime() / 1000 - 601)), deps()), false);
  await expect(authorize(await signed("{}"), deps()), false);
});
Deno.test("no configured secret never means open", async () => {
  await expect(authorize(await signed(fresh, "x"), deps({ secret: null })), false);
  await expect(authorize({ authorization: null, signature: "", body: fresh }, deps({ secret: "" })), false);
});
Deno.test("an admin may run it by hand, a member and a stranger may not", async () => {
  const by = (authorization: string | null) => authorize({ authorization, signature: null, body: "" }, deps());
  await expect(by("Bearer admin"), true);
  await expect(by("Bearer member"), false);
  await expect(by("Bearer forged"), false);
  await expect(by(null), false);
});
