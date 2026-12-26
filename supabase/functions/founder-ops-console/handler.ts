import { decideOpsAuth, type AuthProfile, type AuthUser } from "../../../packages/ops-console/src/auth.ts";
import { planFlagToggle } from "../../../packages/ops-console/src/flags.ts";
import { buildOpsSnapshot } from "../../../packages/ops-console/src/snapshot.ts";
import type { FlagToggleRequest, RawAppSetting, SnapshotInput } from "../../../packages/ops-console/src/types.ts";

export interface OpsStore {
  lookupUser: (authorization: string) => Promise<AuthUser | null>;
  loadProfile: (userId: string) => Promise<AuthProfile | null>;
  loadSnapshot: (now: Date) => Promise<SnapshotInput>;
  loadSettings: () => Promise<RawAppSetting[]>;
  saveSetting: (key: string, value: unknown) => Promise<void>;
  audit: (line: Record<string, unknown>) => void;
}

export interface HandlerResult {
  status: number;
  body: unknown;
}

function asToggle(body: Record<string, unknown>): FlagToggleRequest | null {
  if (typeof body.key !== "string" || body.key.length === 0) return null;
  const path = body.path == null ? null : typeof body.path === "string" ? body.path : null;
  if (typeof body.value !== "boolean" && typeof body.value !== "string") return null;
  return {
    key: body.key,
    path,
    value: body.value,
    confirm: typeof body.confirm === "string" ? body.confirm : null,
  };
}

export async function handleFounderOps(
  req: { method: string; authorization: string | null; body: unknown },
  store: OpsStore,
  now = new Date(),
): Promise<HandlerResult> {
  if (req.method === "OPTIONS") return { status: 200, body: "ok" };
  if (req.method !== "POST") return { status: 405, body: { error: "POST only" } };

  const header = req.authorization;
  if (!header) return { status: 401, body: { error: "Sign in required" } };

  const user = await store.lookupUser(header);
  const profile = user ? await store.loadProfile(user.id) : null;
  const auth = decideOpsAuth({ authorization: header, user, profile });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error } };

  const body = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
  const action = typeof body.action === "string" ? body.action : "snapshot";

  if (action === "snapshot") {
    const input = await store.loadSnapshot(now);
    return { status: 200, body: buildOpsSnapshot(input) };
  }

  if (action === "toggle") {
    const request = asToggle(body);
    if (!request) return { status: 400, body: { error: "A setting key and value are required" } };
    const settings = await store.loadSettings();
    const plan = planFlagToggle(settings, request, auth.userId, now);
    if (!plan.ok) return { status: plan.status, body: { error: plan.error } };
    await store.saveSetting(plan.key, plan.nextValue);
    store.audit({
      event: "app_settings.toggle",
      actorId: plan.audit.actorId,
      role: auth.role,
      key: plan.audit.key,
      path: plan.audit.path,
      previous: plan.audit.previous,
      next: plan.audit.next,
      highImpact: plan.audit.highImpact,
      at: plan.audit.at,
    });
    const input = await store.loadSnapshot(now);
    return {
      status: 200,
      body: {
        ok: true,
        audit: plan.audit,
        snapshot: buildOpsSnapshot(input),
      },
    };
  }

  return { status: 400, body: { error: "Unknown action" } };
}
