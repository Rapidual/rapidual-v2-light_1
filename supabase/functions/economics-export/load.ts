import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  allocateFloorCents,
  pacificDate,
  prop22FloorCents,
  type CostAssumptions,
  type LaundryOrderFacts,
  type OrderFacts,
  type RetailOrderFacts,
  type RouteDayFacts,
  type ShopOrderFacts,
  type SustainabilityFacts,
} from "../../../packages/economics/src/index.ts";

function cents(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function dayOf(value: unknown): string | null {
  return typeof value === "string" ? pacificDate(value) : null;
}

export async function loadAssumptions(client: SupabaseClient, day: string): Promise<CostAssumptions> {
  const { data } = await client
    .from("economics_cost_assumptions")
    .select("effective_on,wash_cost_per_bag_cents,stripe_fee_bps,stripe_fee_fixed_cents,cac_cents")
    .lte("effective_on", day)
    .order("effective_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  return {
    effectiveOn: typeof data?.effective_on === "string" ? data.effective_on : day,
    washCostPerBagCents: cents(data?.wash_cost_per_bag_cents),
    stripeFeeBps: cents(data?.stripe_fee_bps),
    stripeFeeFixedCents: cents(data?.stripe_fee_fixed_cents),
    cacCents: cents(data?.cac_cents),
  };
}

export async function loadOrders(client: SupabaseClient, to: string): Promise<OrderFacts[]> {
  const end = `${to}T23:59:59-08:00`;
  const [laundryRes, shopRes, retailRes, jobsRes, offersRes, claimsRes, stopsRes, plansRes] = await Promise.all([
    client.from("orders").select("id,user_id,zip,created_at,bag_count,counted_at,amount_cents,paid,promo_code,amount_refunded,rewash_of").lte("created_at", end),
    client.from("shop_orders").select("id,user_id,zip,created_at,delivery_cents,final_items_cents,items_cents,final_tax_cents,tax_cents,amount_refunded,payment_status,state").lte("created_at", end),
    client.from("retail_orders").select("id,user_id,zip,created_at,subtotal_cents,amount_refunded,payment_status,status").lte("created_at", end),
    client.from("jobs").select("id,order_id,trip_fee_cents,night_fee_cents"),
    client.from("job_offers").select("job_id,pay_cents,state,trip_minutes,trip_miles").eq("state", "accepted"),
    client.from("claims").select("order_id,wants,decided_cents,by_hand_cents,status"),
    client.from("stops").select("id,service_date,kind,status,order_id,retail_order_id,shop_order_id,assigned_driver_id,accepted_at,completed_at"),
    client.from("route_plans").select("driver_id,service_date,duration_s,distance_m"),
  ]);

  const jobsByOrder = new Map<string, { id: string; trip: number | null; night: number | null }>();
  for (const job of jobsRes.data ?? []) {
    if (typeof job.order_id === "string") {
      jobsByOrder.set(job.order_id, {
        id: job.id as string,
        trip: cents(job.trip_fee_cents),
        night: cents(job.night_fee_cents),
      });
    }
  }
  const payByJob = new Map<string, { pay: number; seconds: number | null; meters: number | null }>();
  for (const offer of offersRes.data ?? []) {
    const pay = cents(offer.pay_cents);
    if (!pay || typeof offer.job_id !== "string") continue;
    const minutes = typeof offer.trip_minutes === "number" ? offer.trip_minutes : null;
    const miles = typeof offer.trip_miles === "number" ? offer.trip_miles : null;
    payByJob.set(offer.job_id, {
      pay,
      seconds: minutes == null ? null : Math.round(minutes * 60),
      meters: miles == null ? null : Math.round(miles * 1609.344),
    });
  }
  const claimByOrder = new Map<string, number>();
  for (const claim of claimsRes.data ?? []) {
    if (typeof claim.order_id !== "string") continue;
    const paid = (cents(claim.decided_cents) ?? 0) + (cents(claim.by_hand_cents) ?? 0);
    if (paid > 0) claimByOrder.set(claim.order_id, (claimByOrder.get(claim.order_id) ?? 0) + paid);
  }

  const stops = stopsRes.data ?? [];
  const serviceDateByOrder = new Map<string, string>();
  for (const stop of stops) {
    const date = typeof stop.service_date === "string" ? stop.service_date : null;
    if (!date) continue;
    if (typeof stop.order_id === "string") serviceDateByOrder.set(`laundry:${stop.order_id}`, date);
    if (typeof stop.retail_order_id === "string") serviceDateByOrder.set(`retail:${stop.retail_order_id}`, date);
    if (typeof stop.shop_order_id === "string") serviceDateByOrder.set(`shop:${stop.shop_order_id}`, date);
  }

  const planByDriverDay = new Map<string, { seconds: number; meters: number }>();
  for (const plan of plansRes.data ?? []) {
    if (typeof plan.driver_id !== "string" || typeof plan.service_date !== "string") continue;
    const seconds = cents(plan.duration_s);
    const meters = cents(plan.distance_m);
    if (seconds == null || meters == null) continue;
    planByDriverDay.set(`${plan.driver_id}:${plan.service_date}`, { seconds, meters });
  }

  const driverByOrder = new Map<string, string>();
  for (const stop of stops) {
    if (typeof stop.assigned_driver_id !== "string") continue;
    if (typeof stop.order_id === "string") driverByOrder.set(`laundry:${stop.order_id}`, stop.assigned_driver_id);
    if (typeof stop.retail_order_id === "string") driverByOrder.set(`retail:${stop.retail_order_id}`, stop.assigned_driver_id);
    if (typeof stop.shop_order_id === "string") driverByOrder.set(`shop:${stop.shop_order_id}`, stop.assigned_driver_id);
  }

  function floorFor(orderKey: string, serviceDate: string | null, offerSeconds: number | null, offerMeters: number | null): number | null {
    if (offerSeconds != null && offerMeters != null && serviceDate) {
      return prop22FloorCents(offerSeconds, offerMeters, serviceDate);
    }
    const driver = driverByOrder.get(orderKey);
    if (!driver || !serviceDate) return null;
    const plan = planByDriverDay.get(`${driver}:${serviceDate}`);
    if (!plan) return null;
    const routeFloor = prop22FloorCents(plan.seconds, plan.meters, serviceDate);
    const orderStops = stops.filter((stop) => {
      if (orderKey.startsWith("laundry:")) return stop.order_id === orderKey.slice(8);
      if (orderKey.startsWith("retail:")) return stop.retail_order_id === orderKey.slice(7);
      return stop.shop_order_id === orderKey.slice(5);
    });
    const orderSeconds = recordedSeconds(orderStops);
    return allocateFloorCents(routeFloor, orderSeconds, plan.seconds);
  }

  const laundry: LaundryOrderFacts[] = (laundryRes.data ?? []).map((row) => {
    const job = jobsByOrder.get(row.id as string);
    const offer = job ? payByJob.get(job.id) : undefined;
    const serviceDate = serviceDateByOrder.get(`laundry:${row.id}`) ?? dayOf(row.created_at);
    return {
      kind: "laundry",
      orderId: row.id as string,
      customerId: (row.user_id as string | null) ?? null,
      zip: (row.zip as string | null) ?? null,
      createdAt: row.created_at as string,
      serviceDate,
      bagCount: typeof row.bag_count === "number" ? row.bag_count : null,
      counted: row.counted_at != null,
      amountCents: cents(row.amount_cents),
      paid: row.paid === true,
      promoCode: (row.promo_code as string | null) ?? null,
      tripFeeCents: job?.trip ?? 0,
      nightFeeCents: job?.night ?? 0,
      amountRefundedCents: cents(row.amount_refunded) ?? 0,
      driverPayoutCents: offer?.pay ?? null,
      prop22FloorCents: floorFor(`laundry:${row.id}`, serviceDate, offer?.seconds ?? null, offer?.meters ?? null),
      rewashOf: (row.rewash_of as string | null) ?? null,
      claimPayoutCents: claimByOrder.get(row.id as string) ?? 0,
    };
  });

  const shopIds = (shopRes.data ?? []).map((row) => row.id as string);
  const commissionByOrder = new Map<string, number | null>();
  if (shopIds.length > 0) {
    const [{ data: stores }, { data: items }] = await Promise.all([
      client.from("shop_order_stores").select("order_id,store_id,commission_bps,state").in("order_id", shopIds),
      client.from("shop_order_items").select("order_id,store_id,price_cents,confirmed_qty,qty").in("order_id", shopIds),
    ]);
    const bps = new Map<string, number | null>();
    for (const store of stores ?? []) {
      bps.set(`${store.order_id}:${store.store_id}`, cents(store.commission_bps));
    }
    const totals = new Map<string, number | null>();
    for (const id of shopIds) totals.set(id, 0);
    for (const item of items ?? []) {
      const orderId = item.order_id as string;
      const rate = bps.get(`${orderId}:${item.store_id}`);
      const qty = typeof item.confirmed_qty === "number" ? item.confirmed_qty : null;
      const price = cents(item.price_cents);
      if (rate == null || qty == null || price == null) {
        totals.set(orderId, null);
        continue;
      }
      const current = totals.get(orderId);
      if (current == null) continue;
      totals.set(orderId, current + Math.round((price * qty * rate) / 10_000));
    }
    for (const [id, value] of totals) commissionByOrder.set(id, value);
  }

  const shop: ShopOrderFacts[] = (shopRes.data ?? []).map((row) => {
    const serviceDate = serviceDateByOrder.get(`shop:${row.id}`) ?? dayOf(row.created_at);
    const paid = row.payment_status === "paid" || row.payment_status === "partially_refunded" || row.state === "confirmed";
    const items = cents(row.final_items_cents) ?? cents(row.items_cents);
    const tax = cents(row.final_tax_cents) ?? cents(row.tax_cents);
    const delivery = cents(row.delivery_cents);
    const captured = items != null && tax != null && delivery != null ? items + tax + delivery : null;
    return {
      kind: "shop",
      orderId: row.id as string,
      customerId: (row.user_id as string | null) ?? null,
      zip: (row.zip as string | null) ?? null,
      createdAt: row.created_at as string,
      serviceDate,
      deliveryCents: delivery,
      commissionCents: commissionByOrder.get(row.id as string) ?? null,
      itemsCents: items,
      taxCents: tax,
      capturedCents: paid ? captured : null,
      paid,
      amountRefundedCents: cents(row.amount_refunded) ?? 0,
      driverPayoutCents: null,
      prop22FloorCents: floorFor(`shop:${row.id}`, serviceDate, null, null),
    };
  });

  const retail: RetailOrderFacts[] = (retailRes.data ?? []).map((row) => {
    const serviceDate = serviceDateByOrder.get(`retail:${row.id}`) ?? dayOf(row.created_at);
    return {
      kind: "retail",
      orderId: row.id as string,
      customerId: (row.user_id as string | null) ?? null,
      zip: (row.zip as string | null) ?? null,
      createdAt: row.created_at as string,
      serviceDate,
      subtotalCents: cents(row.subtotal_cents),
      deliveryCents: 0,
      paid: row.payment_status === "paid" || row.payment_status === "partially_refunded" || row.status === "paid" || row.status === "delivered",
      amountRefundedCents: cents(row.amount_refunded) ?? 0,
      driverPayoutCents: null,
      prop22FloorCents: floorFor(`retail:${row.id}`, serviceDate, null, null),
    };
  });

  return [...laundry, ...shop, ...retail];
}

function recordedSeconds(stops: Array<{ accepted_at?: unknown; completed_at?: unknown }>): number | null {
  let first: number | null = null;
  let last: number | null = null;
  for (const stop of stops) {
    if (typeof stop.accepted_at !== "string" || typeof stop.completed_at !== "string") return null;
    const accepted = Date.parse(stop.accepted_at);
    const completed = Date.parse(stop.completed_at);
    if (!Number.isFinite(accepted) || !Number.isFinite(completed) || completed < accepted) return null;
    first = first == null ? accepted : Math.min(first, accepted);
    last = last == null ? completed : Math.max(last, completed);
  }
  if (first == null || last == null) return null;
  return Math.round((last - first) / 1000);
}

export async function loadRouteDays(client: SupabaseClient, from: string, to: string): Promise<RouteDayFacts[]> {
  const [{ data: stops }, { data: shifts }] = await Promise.all([
    client.from("stops").select("service_date,kind,status,assigned_driver_id").gte("service_date", from).lte("service_date", to),
    client.from("driver_shifts").select("driver_id,started_at,ended_at"),
  ]);
  const days = new Map<string, RouteDayFacts>();
  for (const stop of stops ?? []) {
    if (typeof stop.service_date !== "string") continue;
    const driverKey = typeof stop.assigned_driver_id === "string" ? stop.assigned_driver_id : "";
    const key = `${driverKey}:${stop.service_date}`;
    const row = days.get(key) ?? {
      driverKey,
      serviceDate: stop.service_date,
      laundryStops: 0,
      retailStops: 0,
      completedDrops: 0,
      shiftSeconds: null,
    };
    if (stop.kind === "laundry_pickup" || stop.kind === "laundry_return") row.laundryStops += 1;
    if (stop.kind === "retail_store_pickup" || stop.kind === "retail_dropoff") row.retailStops += 1;
    if (stop.status === "completed") row.completedDrops += 1;
    days.set(key, row);
  }
  for (const row of days.values()) {
    if (!row.driverKey) continue;
    let seconds = 0;
    let any = false;
    for (const shift of shifts ?? []) {
      if (shift.driver_id !== row.driverKey || typeof shift.started_at !== "string") continue;
      const startDay = pacificDate(shift.started_at);
      if (startDay !== row.serviceDate) continue;
      const start = Date.parse(shift.started_at);
      const end = typeof shift.ended_at === "string" ? Date.parse(shift.ended_at) : NaN;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      seconds += Math.round((end - start) / 1000);
      any = true;
    }
    row.shiftSeconds = any ? seconds : null;
  }
  return [...days.values()];
}

export async function loadSustainability(client: SupabaseClient, from: string, to: string): Promise<SustainabilityFacts> {
  const { data: depot } = await client.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const placeholder = depot?.is_placeholder !== false;
  const lat = typeof depot?.lat === "number" ? depot.lat : null;
  const lng = typeof depot?.lng === "number" ? depot.lng : null;
  const confirmed = !placeholder && lat != null && lng != null;

  const { data: carbon } = await client
    .from("carbon_route_days")
    .select("miles_saved,co2_kg,matrix_source,depot_placeholder,service_date")
    .gte("service_date", from)
    .lte("service_date", to);
  const { data: routes } = await client
    .from("route_sustainability")
    .select("miles_saved,co2_kg,matrix_source,depot_placeholder,service_date")
    .gte("service_date", from)
    .lte("service_date", to);

  const sourceRows = (carbon && carbon.length > 0 ? carbon : routes) ?? [];
  const usable = sourceRows.filter((row) => row.depot_placeholder !== true && row.matrix_source === "mapbox");
  if (!confirmed || usable.length === 0) {
    return {
      washhqConfirmed: confirmed,
      washhqLat: lat,
      washhqLng: lng,
      telemetryPresent: false,
      matrixSource: sourceRows[0]?.matrix_source === "mapbox" ? "mapbox" : sourceRows[0]?.matrix_source === "fallback" ? "fallback" : null,
      depotPlaceholder: placeholder,
      milesSaved: null,
      co2Kg: null,
    };
  }
  const milesSaved = usable.reduce((sum, row) => sum + Number(row.miles_saved ?? 0), 0);
  const co2Kg = usable.reduce((sum, row) => sum + Number(row.co2_kg ?? 0), 0);
  return {
    washhqConfirmed: true,
    washhqLat: lat,
    washhqLng: lng,
    telemetryPresent: true,
    matrixSource: "mapbox",
    depotPlaceholder: false,
    milesSaved: Number(milesSaved.toFixed(2)),
    co2Kg: Number(co2Kg.toFixed(3)),
  };
}
