import { createClient } from "npm:@supabase/supabase-js@2";
import { dueBackAt, isBagStage, type BagStage } from "../../../packages/washhq-ops/src/index.ts";
import { handleStation, type StationBag, type StationBin } from "./handler.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

function userClient(req: Request) {
  return createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
}

interface BagRow {
  id: string;
  order_id: string;
  tag_id: string;
  seq: number;
  custody: string;
  custody_at: string;
}

interface OrderRow {
  id: string;
  user_id: string;
  bag_count: number;
  scheduled_for: string;
  preferences: unknown;
}

interface StateRow {
  bag_id: string;
  stage: string;
  held_from: string | null;
  bin_code: string | null;
  operator_id: string | null;
  wash_cost_cents: number;
  sla_due_at: string;
  pickup_at: string;
  rewash_count: number;
}

function asStage(value: string | null | undefined): BagStage {
  return value && isBagStage(value) ? value : "intake";
}

async function namesFor(userIds: string[]): Promise<Map<string, string | null>> {
  const names = new Map<string, string | null>();
  if (userIds.length === 0) return names;
  const { data } = await adminClient.from("profiles").select("id, full_name").in("id", userIds);
  for (const row of data ?? []) names.set(row.id as string, (row.full_name as string | null) ?? null);
  return names;
}

async function ordersFor(orderIds: string[]): Promise<Map<string, OrderRow>> {
  const orders = new Map<string, OrderRow>();
  if (orderIds.length === 0) return orders;
  const { data } = await adminClient.from("orders").select("id, user_id, bag_count, scheduled_for, preferences").in("id", orderIds);
  for (const row of (data ?? []) as OrderRow[]) orders.set(row.id, row);
  return orders;
}

function toStationBag(bag: BagRow, order: OrderRow | undefined, state: StateRow | undefined, customerName: string | null): StationBag {
  const pickupAt = state?.pickup_at ?? bag.custody_at ?? order?.scheduled_for ?? new Date().toISOString();
  const due = state?.sla_due_at ?? dueBackAt(order?.scheduled_for ?? pickupAt).toISOString();
  return {
    bagId: bag.id,
    tagId: bag.tag_id,
    orderId: bag.order_id,
    seq: bag.seq,
    bagCount: order?.bag_count ?? 1,
    custody: bag.custody,
    recorded: Boolean(state),
    stage: asStage(state?.stage),
    heldFrom: state?.held_from && isBagStage(state.held_from) ? state.held_from : null,
    binCode: state?.bin_code ?? null,
    operatorId: state?.operator_id ?? null,
    washCostCents: state?.wash_cost_cents ?? 0,
    slaDueAt: due,
    pickupAt,
    rewashCount: state?.rewash_count ?? 0,
    customerName,
    preferences: order?.preferences ?? {},
    scheduledFor: order?.scheduled_for ?? pickupAt,
  };
}

async function hydrate(bags: BagRow[]): Promise<StationBag[]> {
  const orderIds = [...new Set(bags.map((bag) => bag.order_id))];
  const orders = await ordersFor(orderIds);
  const names = await namesFor([...new Set([...orders.values()].map((order) => order.user_id))]);
  const bagIds = bags.map((bag) => bag.id);
  const states = new Map<string, StateRow>();
  if (bagIds.length) {
    const { data } = await adminClient.from("washhq_bag_state").select("*").in("bag_id", bagIds);
    for (const row of (data ?? []) as StateRow[]) states.set(row.bag_id, row);
  }
  return bags.map((bag) => {
    const order = orders.get(bag.order_id);
    return toStationBag(bag, order, states.get(bag.id), order ? names.get(order.user_id) ?? null : null);
  });
}

serve("washhq-station", async (req) => {
  const limited = await rateLimit(req, "washhq-station");
  if (limited) return limited;
  return handleStation(req, {
    now: () => new Date(),
    enabled: async () => {
      const { data } = await adminClient.from("app_settings").select("value").eq("key", "washhq_station").maybeSingle();
      return data?.value?.enabled === true;
    },
    caller: async () => {
      const { data: { user } } = await userClient(req).auth.getUser();
      if (!user) return null;
      const { data } = await adminClient.from("profiles").select("is_washhq, is_admin").eq("id", user.id).maybeSingle();
      return { id: user.id, isWashhq: data?.is_washhq === true, isAdmin: data?.is_admin === true };
    },
    findBagByTag: async (tagId) => {
      // A hamper's code is on whichever order has it now. One that went home isn't on any.
      const find = adminClient.from("bags").select("id, order_id, tag_id, seq, custody, custody_at");
      const { data } = await (tagId.startsWith("RPL-") ? find.eq("tag_id", tagId) : find.eq("hamper", tagId).neq("custody", "delivered")).maybeSingle();
      if (!data) return null;
      const [bag] = await hydrate([data as BagRow]);
      return bag ?? null;
    },
    listQueue: async () => {
      const { data } = await adminClient
        .from("bags")
        .select("id, order_id, tag_id, seq, custody, custody_at")
        .in("custody", ["at_washhq", "counted", "washing", "ready"]);
      const live = await hydrate((data ?? []) as BagRow[]);
      const handed = await adminClient.from("washhq_bag_state").select("bag_id").eq("stage", "driver_handoff");
      const handedIds = new Set((handed.data ?? []).map((row) => row.bag_id as string));
      if (handedIds.size === 0) return live.filter((bag) => bag.stage !== "driver_handoff");
      const extra = await adminClient.from("bags").select("id, order_id, tag_id, seq, custody, custody_at").in("id", [...handedIds]);
      const done = await hydrate((extra.data ?? []) as BagRow[]);
      const seen = new Set(live.map((bag) => bag.bagId));
      return [...live, ...done.filter((bag) => !seen.has(bag.bagId))].filter((bag) => bag.stage !== "driver_handoff");
    },
    listBins: async () => {
      const { data: bins } = await adminClient.from("washhq_staging_bins").select("code, label, capacity, active").eq("active", true).order("code");
      const { data: staged } = await adminClient.from("washhq_bag_state").select("bin_code").eq("stage", "staged_bin");
      const occupied = new Map<string, number>();
      for (const row of staged ?? []) {
        const code = row.bin_code as string | null;
        if (!code) continue;
        occupied.set(code, (occupied.get(code) ?? 0) + 1);
      }
      return ((bins ?? []) as Array<{ code: string; label: string; capacity: number; active: boolean }>).map((bin) => ({
        ...bin,
        occupied: occupied.get(bin.code) ?? 0,
      })) satisfies StationBin[];
    },
    saveState: async (bag, event) => {
      const { error: stateError } = await adminClient.from("washhq_bag_state").upsert({
        bag_id: bag.bagId,
        stage: bag.stage,
        held_from: bag.heldFrom,
        bin_code: bag.binCode,
        operator_id: bag.operatorId,
        wash_cost_cents: bag.washCostCents,
        sla_due_at: bag.slaDueAt,
        pickup_at: bag.pickupAt,
        rewash_count: bag.rewashCount,
        updated_at: new Date().toISOString(),
      });
      if (stateError) throw stateError;
      const { error: eventError } = await adminClient.from("washhq_bag_events").insert({
        bag_id: bag.bagId,
        from_stage: event.fromStage,
        to_stage: event.toStage,
        bin_code: event.binCode,
        operator_id: event.operatorId,
        wash_cost_cents: event.washCostCents,
        note: event.note,
      });
      if (eventError) throw eventError;
    },
  });
});
