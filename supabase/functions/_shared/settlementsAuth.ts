import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

export const settlementsAdmin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

export async function settlementsFlagOn(): Promise<boolean> {
  const { data } = await settlementsAdmin.from("app_settings").select("value").eq("key", "settlements_engine").maybeSingle();
  const value = data?.value as { enabled?: boolean } | boolean | null;
  if (value === true) return true;
  return typeof value === "object" && value?.enabled === true;
}

export async function callerIsAdmin(req: Request): Promise<boolean> {
  const authorization = req.headers.get("Authorization");
  if (!authorization) return false;
  const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await caller.auth.getUser();
  if (!user) return false;
  const { data } = await settlementsAdmin.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  return data?.is_admin === true;
}

export function settlementsSecretOk(req: Request): boolean {
  const secret = Deno.env.get("SETTLEMENTS_SECRET");
  const header = req.headers.get("x-settlements-secret");
  const service = (req.headers.get("Authorization") ?? "") === `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`;
  return service || Boolean(secret && header === secret);
}

export async function settlementsCallerOk(req: Request): Promise<boolean> {
  return settlementsSecretOk(req) || await callerIsAdmin(req);
}
