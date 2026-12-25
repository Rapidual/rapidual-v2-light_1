import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { appleClientSecret, appleKey, exchangeAppleCode, revokeAppleForDeletion, type AppleDeletion, type AppleKey, type AppleToken } from "./apple.ts";

// A throwaway key, made for each run.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8)).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----`;
const KEY: AppleKey = { clientId: "com.rapidual.consumer", teamId: "TEAM", keyId: "KEY", privateKey: pem };

const decode = (part: string) => atob(part.replace(/-/g, "+").replace(/_/g, "/"));
const idToken = (sub: string) => `x.${btoa(JSON.stringify({ sub }))}.x`;
const reply = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

interface Call { path: string; fields: Record<string, string> }
function apple(answers: Partial<Record<"token" | "revoke", () => Response>>) {
  const calls: Call[] = [];
  const fetcher = (url: string, init: RequestInit) => {
    const path = url.split("/").pop() as "token" | "revoke";
    calls.push({ path, fields: Object.fromEntries(init.body as URLSearchParams) });
    const answer = answers[path];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("offline"));
  };
  return { calls, fetcher };
}

const STORED: AppleToken = { token: "stored", tokenType: "refresh_token" };
function deletion(over: Partial<AppleDeletion>): AppleDeletion & { saved: AppleToken[]; warnings: string[] } {
  const saved: AppleToken[] = [];
  const warnings: string[] = [];
  return {
    key: KEY, usesApple: true, subject: "me", code: null, stored: null, fetcher: apple({}).fetcher,
    save: (token) => { saved.push(token); return Promise.resolve(); },
    warn: (message) => { warnings.push(message); },
    saved, warnings, ...over,
  };
}

Deno.test("the key needs all three parts, and takes one written on a single line", () => {
  const all: Record<string, string> = { APPLE_TEAM_ID: "T", APPLE_KEY_ID: "K", APPLE_PRIVATE_KEY: "a\\nb" };
  assertEquals(appleKey((n) => all[n]), { clientId: "com.rapidual.consumer", teamId: "T", keyId: "K", privateKey: "a\nb" });
  for (const missing of Object.keys(all)) assertEquals(appleKey((n) => (n === missing ? undefined : all[n])), null);
});

Deno.test("the client secret is signed with our key and lasts five minutes", async () => {
  const jwt = await appleClientSecret(KEY, new Date(1_800_000_000_000));
  const [head, claims, signature] = jwt.split(".") as [string, string, string];
  assertEquals(JSON.parse(decode(head)), { alg: "ES256", kid: "KEY" });
  assertEquals(JSON.parse(decode(claims)), {
    iss: "TEAM", iat: 1_800_000_000, exp: 1_800_000_300, aud: "https://appleid.apple.com", sub: "com.rapidual.consumer",
  });
  const bytes = Uint8Array.from(decode(signature), (c) => c.charCodeAt(0));
  assertEquals(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, bytes, new TextEncoder().encode(`${head}.${claims}`)), true);
});

Deno.test("deleting with a new code exchanges it, keeps the token, and revokes that token", async () => {
  const { calls, fetcher } = apple({ token: () => reply(200, { refresh_token: "fresh", id_token: idToken("me") }), revoke: () => reply(200) });
  const input = deletion({ code: "code-from-app", stored: STORED, fetcher });
  assertEquals(await revokeAppleForDeletion(input), "revoked");
  assertEquals(calls.map((c) => c.path), ["token", "revoke"]);
  assertEquals([calls[0]!.fields.code, calls[0]!.fields.grant_type], ["code-from-app", "authorization_code"]);
  assertEquals([calls[1]!.fields.token, calls[1]!.fields.token_type_hint, calls[1]!.fields.client_id], ["fresh", "refresh_token", "com.rapidual.consumer"]);
  assertEquals(input.saved, [{ token: "fresh", tokenType: "refresh_token" }]);
});

Deno.test("without a code, or with a used one, the token from sign-in is revoked", async () => {
  for (const code of [null, "already-used"]) {
    const { calls, fetcher } = apple({ token: () => reply(400, { error: "invalid_grant" }), revoke: () => reply(200) });
    assertEquals(await revokeAppleForDeletion(deletion({ code, stored: STORED, fetcher })), "revoked");
    assertEquals(calls.at(-1)!.fields.token, "stored");
  }
});

Deno.test("another person's Apple account is never revoked", async () => {
  const { calls, fetcher } = apple({ token: () => reply(200, { refresh_token: "theirs", id_token: idToken("someone-else") }), revoke: () => reply(200) });
  const input = deletion({ code: "code-from-app", fetcher });
  assertEquals(await revokeAppleForDeletion(input), "by_hand");
  assertEquals(calls.map((c) => c.path), ["token"]);
  assertEquals(input.saved, []);
  assertEquals(input.warnings.length > 0, true);
});

Deno.test("the deletion stops when Apple can't be reached or refuses us", async () => {
  const cases: Partial<AppleDeletion>[] = [
    { stored: STORED },
    { stored: STORED, fetcher: apple({ revoke: () => reply(500) }).fetcher },
    { stored: STORED, fetcher: apple({ revoke: () => reply(400, { error: "invalid_client" }) }).fetcher },
    { code: "code-from-app", fetcher: apple({ token: () => reply(400, { error: "invalid_client" }) }).fetcher },
    { code: "code-from-app", fetcher: apple({ token: () => reply(503) }).fetcher },
  ];
  for (const over of cases) await assertRejects(() => revokeAppleForDeletion(deletion(over)), Error, "Apple");
});

Deno.test("a failed revoke has already kept the new token for the retry", async () => {
  const { fetcher } = apple({ token: () => reply(200, { refresh_token: "fresh" }), revoke: () => reply(500) });
  const input = deletion({ code: "code-from-app", fetcher });
  await assertRejects(() => revokeAppleForDeletion(input));
  assertEquals(input.saved.map((t) => t.token), ["fresh"]);
});

Deno.test("nothing to revoke still lets the deletion finish", async () => {
  const none = apple({});
  assertEquals(await revokeAppleForDeletion(deletion({ usesApple: false, key: null, fetcher: none.fetcher })), "nothing_to_revoke");
  assertEquals(await revokeAppleForDeletion(deletion({ fetcher: none.fetcher })), "by_hand");
  assertEquals(none.calls.length, 0);
});

Deno.test("without our key the deletion finishes, and the customer is shown the last step", async () => {
  const none = apple({});
  for (const over of [{ stored: STORED }, { code: "code-from-app" }, {}] as Partial<AppleDeletion>[]) {
    const input = deletion({ ...over, key: null, fetcher: none.fetcher });
    assertEquals(await revokeAppleForDeletion(input), "by_hand");
    // The log names what to set, and never a value.
    assertEquals(input.warnings.some((w) => w.includes("APPLE_KEY_ID")), true);
  }
  assertEquals(none.calls.length, 0);
});

Deno.test("no message carries a token or a code", async () => {
  const { fetcher } = apple({ token: () => reply(400, { error: "invalid_client", detail: "code-from-app" }) });
  const result = await exchangeAppleCode(KEY, "code-from-app", fetcher);
  assertEquals(JSON.stringify(result).includes("code-from-app"), false);
});
