#!/usr/bin/env node
/**
 * Two sign-ins for rehearsing Apple's review on this computer: a customer with an
 * address inside a pilot ZIP, and a driver.
 *
 * Local only. It refuses any other server, so it can never touch the hosted project.
 * For the real review, docs/app-store-review.md says how to make the same two
 * accounts through the app itself.
 *
 *   supabase start
 *   SUPABASE_SERVICE_ROLE_KEY=<the local key "supabase status" prints> \
 *   REVIEW_PASSWORD=<any 12 characters or more> node scripts/seed-app-review.mjs
 */
import { pathToFileURL } from "node:url";

export const REVIEW_ACCOUNTS = [
  { email: "review-customer@rapidual.test", full_name: "App Review Customer", driver: false },
  { email: "review-driver@rapidual.test", full_name: "App Review Driver", driver: true },
];
/** Newport Beach Civic Center, a public building in launch ZIP 92660. */
export const REVIEW_ADDRESS = { label: "Home", line1: "100 Civic Center Dr", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.6105, lng: -117.8706 };

/** Only this computer. A hosted address, a look-alike, or a sign-in inside the URL all fail. */
export function assertLocal(url) {
  const { protocol, hostname, username } = new URL(url);
  if (protocol !== "http:" || username || !["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
    throw new Error(`Refusing ${hostname}. This script only runs against Supabase on this computer.`);
  }
  return url.replace(/\/$/, "");
}

async function main() {
  const base = assertLocal(process.env.SUPABASE_URL ?? "http://127.0.0.1:54321");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const password = process.env.REVIEW_PASSWORD;
  if (!key) throw new Error('Set SUPABASE_SERVICE_ROLE_KEY to the local key that "supabase status" prints.');
  if (!password || password.length < 12) throw new Error("Set REVIEW_PASSWORD to 12 characters or more. It is never saved.");

  const call = async (path, method = "GET", body, prefer) => {
    const res = await fetch(`${base}${path}`, {
      method,
      redirect: "error",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path.split("?")[0]} failed with ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };

  const { users } = await call("/auth/v1/admin/users?per_page=1000");
  for (const account of REVIEW_ACCOUNTS) {
    const login = { password, email_confirm: true, user_metadata: { full_name: account.full_name } };
    const found = users.find((user) => user.email === account.email);
    const { id } = found
      ? await call(`/auth/v1/admin/users/${found.id}`, "PUT", login)
      : await call("/auth/v1/admin/users", "POST", { email: account.email, ...login });
    await call(`/rest/v1/profiles?id=eq.${id}`, "PATCH", { full_name: account.full_name, is_driver: account.driver });
    if (!account.driver) {
      const saved = await call(`/rest/v1/addresses?user_id=eq.${id}&select=id`);
      // Picked from the address search, like a customer's. Without that the app asks them to verify it, and nobody can book.
      const address = { ...REVIEW_ADDRESS, geocoded_lat: REVIEW_ADDRESS.lat, geocoded_lng: REVIEW_ADDRESS.lng, verified_source: "mapbox_search", mapbox_id: "app-review" };
      if (saved.length === 0) await call("/rest/v1/addresses", "POST", { user_id: id, ...address });
      else await call(`/rest/v1/addresses?id=eq.${saved[0].id}`, "PATCH", address);
    }
    console.log(`Ready: ${account.email} (${account.driver ? "driver" : "customer"})`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
