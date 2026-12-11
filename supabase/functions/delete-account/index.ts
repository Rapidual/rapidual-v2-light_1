import { handleDeleteAccount, type StoredPhoto } from "../../../packages/utils/src/edge/handlers.ts";
import {
  appleSkipLog,
  isStripeCustomerAlreadyGone,
  planAppleRevoke,
  removeStoredPhotos,
  signedInWithApple,
  stripeCustomerDeleteIdempotencyKey,
  type AppleSkipReason,
  type StripeCustomerDeleteError,
} from "../../../packages/utils/src/accountDeletion.ts";
import { adminClient, stripe, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// Member JWT only. A user id in the body is ignored.
// Block first (including a delivered order that is still unpaid or failed),
// mark the account deletion_pending, then delete the Stripe customer, remove
// photo files through the Storage API, anonymize books, and delete the auth user.
// Sign in with Apple revoke is unchanged and is a known open decision (B-116).

const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";
const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";

interface AppleConfig {
  clientId: string;
  clientSecret: string;
}

function appleConfig(): AppleConfig | null {
  const clientId = Deno.env.get("APPLE_CLIENT_ID") ?? Deno.env.get("SUPABASE_AUTH_APPLE_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("APPLE_CLIENT_SECRET") ?? Deno.env.get("SUPABASE_AUTH_APPLE_SECRET") ?? "";
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

function stripeErrorShape(error: unknown): StripeCustomerDeleteError {
  if (typeof error !== "object" || error === null) return {};
  const candidate = error as { statusCode?: unknown; code?: unknown; raw?: { code?: unknown } };
  const rawCode = candidate.raw?.code;
  return {
    statusCode: typeof candidate.statusCode === "number" ? candidate.statusCode : undefined,
    code: typeof candidate.code === "string" ? candidate.code : typeof rawCode === "string" ? rawCode : undefined,
  };
}

function logAppleSkip(reason: AppleSkipReason): void {
  console.warn(appleSkipLog(reason));
}

async function jwtUser(req: Request): Promise<{ id: string; identity: { provider?: string; providers?: string[]; identityProviders?: string[] } } | null> {
  const { data: { user } } = await userClient(req).auth.getUser();
  if (!user) return null;
  const app = user.app_metadata as { provider?: string; providers?: string[] } | undefined;
  const identities = user.identities ?? [];
  return {
    id: user.id,
    identity: {
      provider: app?.provider,
      providers: app?.providers,
      identityProviders: identities.map((row) => row.provider),
    },
  };
}

async function storedAppleToken(userId: string): Promise<{ token: string; tokenType: string } | null> {
  const { data, error } = await adminClient
    .from("apple_refresh_tokens")
    .select("refresh_token, token_type")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  const token = data?.refresh_token;
  if (typeof token !== "string" || token.length === 0) return null;
  const tokenType = data?.token_type === "access_token" ? "access_token" : "refresh_token";
  return { token, tokenType };
}

async function linkApple(req: Request, authorizationCode: unknown): Promise<Response> {
  const user = await jwtUser(req);
  if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
  if (typeof authorizationCode !== "string" || authorizationCode.length < 8 || authorizationCode.length > 512) {
    return json({ ok: false, message: "Missing Apple authorization code" }, 400);
  }
  const config = appleConfig();
  if (!config) {
    logAppleSkip("secret_not_configured");
    return json({ ok: true, skipped: true });
  }
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code: authorizationCode,
    grant_type: "authorization_code",
  });
  try {
    const response = await fetch(APPLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) {
      console.warn(`delete-account: Apple token exchange returned ${response.status}; Sign in with Apple was not stored.`);
      return json({ ok: true, skipped: true });
    }
    const payload = await response.json() as { refresh_token?: unknown; access_token?: unknown };
    const refresh = typeof payload.refresh_token === "string" ? payload.refresh_token : null;
    const access = typeof payload.access_token === "string" ? payload.access_token : null;
    const token = refresh ?? access;
    if (!token) {
      logAppleSkip("no_refresh_token");
      return json({ ok: true, skipped: true });
    }
    const { error } = await adminClient.from("apple_refresh_tokens").upsert({
      user_id: user.id,
      refresh_token: token,
      token_type: refresh ? "refresh_token" : "access_token",
      updated_at: new Date().toISOString(),
    });
    if (error) {
      console.warn("delete-account: could not store the Apple token; Sign in with Apple was not stored.");
      return json({ ok: true, skipped: true });
    }
  } catch (error) {
    console.warn(`delete-account: Apple token exchange failed; Sign in with Apple was not stored. ${error instanceof Error ? error.message : "Error"}`);
    return json({ ok: true, skipped: true });
  }
  return json({ ok: true });
}

async function listFolder(bucket: string, prefix: string): Promise<string[]> {
  const { data, error } = await adminClient.storage.from(bucket).list(prefix);
  if (error || !data) return [];
  const paths: string[] = [];
  for (const item of data) {
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id == null) paths.push(...await listFolder(bucket, path));
    else paths.push(path);
  }
  return paths;
}

async function photoPaths(userId: string): Promise<StoredPhoto[]> {
  const files: StoredPhoto[] = [];
  const { data: orders } = await adminClient.from("orders").select("id").eq("user_id", userId);
  const orderIds = (orders ?? []).map((row) => row.id as string);
  if (orderIds.length > 0) {
    const { data: photos } = await adminClient.from("custody_photos").select("storage_path").in("order_id", orderIds);
    for (const photo of photos ?? []) {
      if (typeof photo.storage_path === "string" && photo.storage_path.length > 0) {
        files.push({ bucket: "custody-photos", path: photo.storage_path });
      }
    }
    const { data: stops } = await adminClient.from("stops").select("proof_photo_path").in("order_id", orderIds);
    for (const stop of stops ?? []) {
      if (typeof stop.proof_photo_path === "string" && stop.proof_photo_path.length > 0) {
        files.push({ bucket: "custody-photos", path: stop.proof_photo_path });
      }
    }
  }
  const listed = await listFolder("custody-photos", userId);
  for (const path of listed) files.push({ bucket: "custody-photos", path });
  return files;
}

async function revokeApple(userId: string): Promise<void> {
  const user = await jwtUserFromId(userId);
  const stored = await storedAppleToken(userId);
  const plan = planAppleRevoke({
    signedInWithApple: user || stored !== null,
    secretConfigured: appleConfig() !== null,
    hasRefreshToken: stored !== null,
  });
  if (plan.action === "skip") {
    if (plan.reason !== "not_apple") logAppleSkip(plan.reason);
    return;
  }
  const config = appleConfig();
  if (!config || !stored) {
    logAppleSkip("no_refresh_token");
    return;
  }
  try {
    const response = await fetch(APPLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        token: stored.token,
        token_type_hint: stored.tokenType,
      }),
    });
    if (!response.ok) console.warn(`delete-account: Apple revoke returned ${response.status}.`);
  } catch (error) {
    console.warn(`delete-account: Apple revoke failed. ${error instanceof Error ? error.message : "Error"}`);
  }
}

async function jwtUserFromId(userId: string): Promise<boolean> {
  const { data, error } = await adminClient.auth.admin.getUserById(userId);
  if (error || !data.user) return false;
  const app = data.user.app_metadata as { provider?: string; providers?: string[] } | undefined;
  return signedInWithApple({
    provider: app?.provider,
    providers: app?.providers,
    identityProviders: (data.user.identities ?? []).map((row) => row.provider),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST required" }, 405);

  let body: { confirm?: unknown; action?: unknown; authorizationCode?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, message: 'Send { confirm: "DELETE" }' }, 400);
  }
  if (body.action === "link-apple") return linkApple(req, body.authorizationCode);

  try {
    const user = await jwtUser(req);
    const userId = user?.id ?? "";
    const [{ data: orders }, { data: retail }, { data: profile }] = user
      ? await Promise.all([
        adminClient.from("orders").select("stage, payment_status, paid").eq("user_id", user.id),
        adminClient.from("retail_orders").select("status").eq("user_id", user.id),
        adminClient.from("profiles").select("stripe_customer_id").eq("id", user.id).maybeSingle(),
      ])
      : [{ data: [] }, { data: [] }, { data: null }];
    let stripeCustomerId = typeof profile?.stripe_customer_id === "string" ? profile.stripe_customer_id : null;
    if (!stripeCustomerId && user) {
      const { data: saved } = await adminClient
        .from("deletion_stripe_customers")
        .select("stripe_customer_id")
        .eq("user_id", user.id)
        .maybeSingle();
      if (typeof saved?.stripe_customer_id === "string" && saved.stripe_customer_id.length > 0) {
        stripeCustomerId = saved.stripe_customer_id;
      }
    }
    const photos = user ? await photoPaths(user.id) : [];
    const result = await handleDeleteAccount({ confirm: body.confirm }, user ? { id: user.id } : null, {
      orders: (orders ?? []).map((row) => ({
        stage: String(row.stage),
        paymentStatus: typeof row.payment_status === "string" ? row.payment_status : null,
        paid: row.paid === true,
      })),
      retail: (retail ?? []).map((row) => ({ status: String(row.status) })),
      stripeCustomerId,
      markDeletionPending: async (id) => {
        const { data, error } = await adminClient.rpc("begin_account_deletion", { p_user: id });
        if (error) return "error";
        const body = data as { ok?: boolean; blocked?: boolean } | null;
        if (body?.blocked) return "blocked";
        return body?.ok === true ? "marked" : "error";
      },
      deleteStripeCustomer: async (customerId) => {
        try {
          await stripe.customers.del(customerId, {}, {
            idempotencyKey: stripeCustomerDeleteIdempotencyKey(userId),
          });
        } catch (error) {
          // A retry after a successful delete sees resource_missing. The handler treats that as success.
          if (isStripeCustomerAlreadyGone(stripeErrorShape(error))) return;
          throw error;
        }
      },
      photos,
      listPaymentIntentStatuses: async (customerId) => {
        const listed = await stripe.paymentIntents.list({ customer: customerId, limit: 100 });
        return listed.data.map((intent) => intent.status);
      },
      removePhotos: async (files) => {
        const failures = await removeStoredPhotos(adminClient.storage, files);
        if (failures.length > 0) throw new Error(failures.join("; "));
      },
      anonymize: async (id) => {
        await revokeApple(id);
        const { error } = await adminClient.rpc("anonymize_deleted_account", { p_user: id });
        return error?.message ?? null;
      },
      deleteUser: async (id) => {
        const { error } = await adminClient.auth.admin.deleteUser(id);
        return error?.message ?? null;
      },
    });
    return json(result.body, result.status);
  } catch (error) {
    console.warn(`delete-account: ${error instanceof Error ? error.message : "Error"}`);
    return json({ ok: false, nothingDeleted: true, message: "Account deletion did not finish. Try again." }, 503);
  }
});
