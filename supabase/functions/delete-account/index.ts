import { handleDeleteAccount, type StoredPhoto } from "../../../packages/utils/src/edge/handlers.ts";
import {
  isStripeCustomerAlreadyGone,
  removeStoredPhotos,
  signedInWithApple,
  stripeCustomerDeleteIdempotencyKey,
  type StripeCustomerDeleteError,
} from "../../../packages/utils/src/accountDeletion.ts";
import { appleKey, exchangeAppleCode, revokeAppleForDeletion, type AppleToken } from "../_shared/apple.ts";
import { adminClient, stripe, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Member JWT only. A user id in the body is ignored.
// Block first (including a delivered order that is still unpaid or failed),
// mark the account deletion_pending, then delete the Stripe customer, remove
// photo files through the Storage API, anonymize books, and delete the auth user.
// Sign in with Apple is revoked before anything personal is removed (B-116). If
// Apple cannot be reached, the login stays and the customer can try again. If
// our Apple key is missing, an Apple account's deletion does not start.

function stripeErrorShape(error: unknown): StripeCustomerDeleteError {
  if (typeof error !== "object" || error === null) return {};
  const candidate = error as { statusCode?: unknown; code?: unknown; raw?: { code?: unknown } };
  const rawCode = candidate.raw?.code;
  return {
    statusCode: typeof candidate.statusCode === "number" ? candidate.statusCode : undefined,
    code: typeof candidate.code === "string" ? candidate.code : typeof rawCode === "string" ? rawCode : undefined,
  };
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

async function storedAppleToken(userId: string): Promise<AppleToken | null> {
  const { data, error } = await adminClient
    .from("apple_refresh_tokens")
    .select("refresh_token, token_type")
    .eq("user_id", userId)
    .maybeSingle();
  // A failed read is not "no token". Stop, so a retry can still revoke it.
  if (error) throw new Error("could not read the Apple token");
  const token = data?.refresh_token;
  if (typeof token !== "string" || token.length === 0) return null;
  const tokenType = data?.token_type === "access_token" ? "access_token" : "refresh_token";
  return { token, tokenType };
}

async function saveAppleToken(userId: string, token: AppleToken): Promise<void> {
  const { error } = await adminClient.from("apple_refresh_tokens").upsert({
    user_id: userId,
    refresh_token: token.token,
    token_type: token.tokenType,
    updated_at: new Date().toISOString(),
  });
  if (error) console.warn("delete-account: could not store the Apple token.");
}

function authorizationCodeFrom(value: unknown): string | null {
  return typeof value === "string" && value.length >= 8 && value.length <= 2048 ? value : null;
}

/** Called after sign-in. Best effort: the app asks for a new code at deletion anyway. */
async function linkApple(req: Request, authorizationCode: unknown): Promise<Response> {
  const user = await jwtUser(req);
  if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
  const code = authorizationCodeFrom(authorizationCode);
  if (!code) return json({ ok: false, message: "Missing Apple authorization code" }, 400);
  const key = appleKey((name) => Deno.env.get(name));
  if (!key) {
    console.warn("delete-account: the Apple key is not configured, so no Apple token was stored.");
    return json({ ok: true, skipped: true });
  }
  const exchanged = await exchangeAppleCode(key, code, fetch);
  if (exchanged.status !== "ok") {
    console.warn(`delete-account: no Apple token was stored: ${exchanged.status === "unavailable" ? exchanged.reason : "bad code"}.`);
    return json({ ok: true, skipped: true });
  }
  await saveAppleToken(user.id, exchanged.token);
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
  // A store order's delivery photo is on its stop.
  const { data: shop } = await adminClient.from("shop_orders").select("id").eq("user_id", userId);
  if (shop && shop.length > 0) {
    const { data: drops } = await adminClient.from("stops").select("proof_photo_path").in("shop_order_id", shop.map((row) => row.id as string));
    for (const drop of drops ?? []) if (typeof drop.proof_photo_path === "string" && drop.proof_photo_path) files.push({ bucket: "custody-photos", path: drop.proof_photo_path });
  }
  // claim-photos holds evidence a customer attached to a claim. The path starts with their user id.
  const { data: claims } = await adminClient.from("customer_claims").select("photo_paths").eq("user_id", userId);
  for (const claim of claims ?? []) {
    const paths = Array.isArray(claim.photo_paths) ? claim.photo_paths : [];
    for (const path of paths) {
      if (typeof path === "string" && path.length > 0) files.push({ bucket: "claim-photos", path });
    }
  }
  const { data: compliance } = await adminClient.from("driver_compliance_docs").select("storage_path").eq("driver_id", userId);
  for (const doc of compliance ?? []) {
    if (typeof doc.storage_path === "string" && doc.storage_path.length > 0) {
      files.push({ bucket: "driver-documents", path: doc.storage_path });
    }
  }
  // driver-documents holds license and insurance photos. driver-health holds proof of a health plan. feedback-photos holds what a
  // tester sent, and claim-photos what a customer sent with a claim. Accident photos stay with the report, which the law has us keep.
  for (const bucket of ["custody-photos", "driver-documents", "driver-health", "feedback-photos", "claim-photos"]) {
    for (const path of await listFolder(bucket, userId)) files.push({ bucket, path });
  }
  return files;
}

async function appleIdentity(userId: string): Promise<{ usesApple: boolean; subject: string | null }> {
  const { data, error } = await adminClient.auth.admin.getUserById(userId);
  if (error || !data.user) throw new Error("could not read the sign-in methods");
  const app = data.user.app_metadata as { provider?: string; providers?: string[] } | undefined;
  const identities = data.user.identities ?? [];
  const subject = identities.find((row) => row.provider === "apple")?.identity_data?.sub;
  return {
    usesApple: signedInWithApple({
      provider: app?.provider,
      providers: app?.providers,
      identityProviders: identities.map((row) => row.provider),
    }),
    subject: typeof subject === "string" ? subject : null,
  };
}

async function revokeApple(userId: string, code: string | null) {
  const [identity, stored] = await Promise.all([appleIdentity(userId), storedAppleToken(userId)]);
  return await revokeAppleForDeletion({
    ...identity,
    key: appleKey((name) => Deno.env.get(name)),
    code,
    stored,
    save: (token) => saveAppleToken(userId, token),
    fetcher: fetch,
    warn: (message) => console.warn(`delete-account: ${message}.`),
  });
}

serve("delete-account", async (req) => {
  const limited = await rateLimit(req, "delete-account");
  if (limited) return limited;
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
    const [{ data: orders }, { data: retail }, { data: profile }, block] = user
      ? await Promise.all([
        adminClient.from("orders").select("stage, payment_status, paid").eq("user_id", user.id),
        adminClient.from("retail_orders").select("status").eq("user_id", user.id),
        adminClient.from("profiles").select("stripe_customer_id").eq("id", user.id).maybeSingle(),
        adminClient.rpc("account_deletion_block_reason", { p_user: user.id }),
      ])
      : [{ data: [] }, { data: [] }, { data: null }, { data: null, error: null }];
    if (block.error) throw new Error("could not check whether deletion may start");
    const orderRows = [...(orders ?? [])];
    // Store deliveries and on-demand pickups are not in the laundry list above.
    // The database sentence is the same, and the handler answers with that block.
    if (typeof block.data === "string" && block.data.length > 0) {
      orderRows.push({ stage: "scheduled", payment_status: null, paid: null });
    }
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
    let appleByHand = false;
    const result = await handleDeleteAccount({ confirm: body.confirm }, user ? { id: user.id } : null, {
      orders: orderRows.map((row) => ({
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
          // A retry after a successful delete sees resource_missing. That is success.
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
        appleByHand = (await revokeApple(id, authorizationCodeFrom(body.authorizationCode))) === "by_hand";
        const { error } = await adminClient.rpc("anonymize_deleted_account", { p_user: id });
        return error?.message ?? null;
      },
      deleteUser: async (id) => {
        const { error } = await adminClient.auth.admin.deleteUser(id);
        return error?.message ?? null;
      },
    });
    return json(appleByHand && result.status === 200 ? { ...result.body, appleByHand } : result.body, result.status);
  } catch (error) {
    caught(req, error);
    console.warn(`delete-account: ${error instanceof Error ? error.message : "Error"}`);
    return json({ ok: false, nothingDeleted: true, message: "Account deletion did not finish. Try again." }, 503);
  }
});
