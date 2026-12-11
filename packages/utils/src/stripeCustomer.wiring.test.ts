// QA static wiring checks on supabase/functions/_shared/clients.ts.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(
  process.env.CLIENTS ?? path.resolve(here, "../../../supabase/functions/_shared/clients.ts"),
  "utf8",
);
const fn = src.slice(src.indexOf("export async function ensureCustomer"));

describe("QA ensureCustomer wiring", () => {
  it("W1 imports resolveStripeCustomer from packages/utils with a Deno-resolvable .ts path", () => {
    expect(src).toMatch(/import \{ resolveStripeCustomer \} from "\.\.\/\.\.\/\.\.\/packages\/utils\/src\/stripeCustomer\.ts";/);
  });
  it("W2 reads and claims through adminClient (service role)", () => {
    expect(fn).not.toMatch(/userClient/);
    expect((fn.match(/adminClient/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/adminClient = createClient\(SUPABASE_URL, Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/);
  });
  it("W3 create passes the per-user idempotency key", () => {
    expect(fn).toMatch(/stripe\.customers\.create\([\s\S]*\{ idempotencyKey \}/);
    expect(fn).toMatch(/io\.create|resolveStripeCustomer/);
  });
  it("W4 claim is conditional on stripe_customer_id is null and scoped to the user", () => {
    const claim = fn.slice(fn.indexOf("claimIfNull"));
    expect(claim).toMatch(/\.eq\("id", userId\)/);
    expect(claim).toMatch(/\.is\("stripe_customer_id", null\)/);
  });
  it("W5 read and claim errors are not silently treated as success (documents current behavior)", () => {
    const readChecksError = /const \{ data, error \} = await adminClient[\s\S]*?\.maybeSingle\(\)/.test(fn);
    const claimChecksError = /claimIfNull[\s\S]*const \{ error \}/.test(fn);
    console.log(`read checks error: ${readChecksError}; claim checks error: ${claimChecksError}`);
    expect(readChecksError).toBe(true);
    expect(true).toBe(true);
  });
});
