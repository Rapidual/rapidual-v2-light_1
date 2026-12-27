import { customerLabel, redactName } from "./redact.ts";
import {
  cityForZip,
  countSla,
  isActiveJob,
  isActiveLaundry,
  isActiveRetail,
  isActiveShop,
  jobSla,
  laundrySla,
  retailSla,
  shopSla,
} from "./alerts.ts";
import { hoursBetween } from "./clock.ts";
import { evaluateOnDemandWindow } from "./window.ts";
import type {
  DispatchOverview,
  DriverActivity,
  LiveOrderRow,
  RawBag,
  RawDriverLocation,
  RawDriverShift,
  RawJob,
  RawOrder,
  RawProfile,
  RawRetailOrder,
  RawShopOrder,
  SnapshotInput,
  StatusCount,
  WashHqQueueHealth,
} from "./types.ts";

const STALE_GPS_MS = 3 * 60_000;
const WASHHQ_STUCK_HOURS = 18;

function profileMap(profiles: RawProfile[]): Map<string, RawProfile> {
  return new Map(profiles.map((row) => [row.id, row]));
}

function countBy(rows: LiveOrderRow[]): StatusCount[] {
  const map = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.kind}:${row.status}`;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => a.status.localeCompare(b.status));
}

export function washHqHealth(bags: RawBag[], now: Date): WashHqQueueHealth {
  const counts = {
    atWashHq: 0,
    counted: 0,
    washing: 0,
    ready: 0,
    outForDelivery: 0,
    stuckOverHours: 0,
  };
  for (const bag of bags) {
    const custody = bag.custody ?? "";
    if (custody === "at_washhq") counts.atWashHq += 1;
    if (custody === "counted") counts.counted += 1;
    if (custody === "washing") counts.washing += 1;
    if (custody === "ready") counts.ready += 1;
    if (custody === "out_for_delivery") counts.outForDelivery += 1;
    if (["at_washhq", "counted", "washing"].includes(custody) && bag.custody_at) {
      const hours = hoursBetween(bag.custody_at, now);
      if (hours != null && hours >= WASHHQ_STUCK_HOURS) counts.stuckOverHours += 1;
    }
  }
  return counts;
}

export function driverActivity(
  shifts: RawDriverShift[],
  locations: RawDriverLocation[],
  profiles: RawProfile[],
  now: Date,
): DriverActivity {
  const names = profileMap(profiles);
  const loc = new Map(locations.map((row) => [row.driver_id, row]));
  const online = shifts.filter((row) => !row.ended_at);
  const drivers = online.map((shift) => {
    const seenAt = loc.get(shift.driver_id)?.seen_at ?? null;
    const seen = seenAt ? new Date(seenAt).getTime() : NaN;
    const stale = !Number.isFinite(seen) || now.getTime() - seen > STALE_GPS_MS;
    const named = redactName(names.get(shift.driver_id)?.full_name);
    return {
      id: shift.driver_id,
      label: named === "Customer" ? `Driver ${shift.driver_id.slice(0, 8)}` : named,
      seenAt,
      stale,
    };
  });
  return {
    online: drivers.length,
    staleGps: drivers.filter((row) => row.stale).length,
    drivers,
  };
}

export function buildDispatchOverview(input: SnapshotInput): DispatchOverview {
  const profiles = profileMap(input.profiles);
  const orders: LiveOrderRow[] = [];

  for (const order of input.orders.filter(isActiveLaundry)) {
    const sla = laundrySla(order, input.now);
    orders.push({
      id: order.id,
      kind: "laundry",
      status: order.stage ?? "unknown",
      zip: order.zip ?? null,
      city: cityForZip(order.zip),
      customerLabel: customerLabel(order.user_id ? profiles.get(order.user_id) : null, order.user_id),
      bags: order.bag_count ?? null,
      scheduledFor: order.scheduled_for ?? null,
      driverLabel: order.driver?.name ? redactName(order.driver.name) : null,
      paymentStatus: order.payment_status ?? null,
      slaRisk: sla.risk,
      slaReason: sla.reason,
      createdAt: order.created_at ?? input.now.toISOString(),
    });
  }

  for (const job of input.jobs.filter(isActiveJob)) {
    const sla = jobSla(job, input.now);
    orders.push({
      id: job.id,
      kind: "on_demand",
      status: job.state ?? "unknown",
      zip: job.zip ?? null,
      city: cityForZip(job.zip),
      customerLabel: customerLabel(job.user_id ? profiles.get(job.user_id) : null, job.user_id),
      bags: job.bags ?? null,
      scheduledFor: job.search_started_at ?? job.created_at ?? null,
      driverLabel: job.driver_id ? redactName(profiles.get(job.driver_id)?.full_name) : null,
      paymentStatus: null,
      slaRisk: sla.risk,
      slaReason: sla.reason,
      createdAt: job.created_at ?? input.now.toISOString(),
    });
  }

  for (const order of input.retailOrders.filter(isActiveRetail)) {
    const sla = retailSla(order, input.now);
    orders.push({
      id: order.id,
      kind: "retail",
      status: order.status ?? "unknown",
      zip: null,
      city: null,
      customerLabel: customerLabel(order.user_id ? profiles.get(order.user_id) : null, order.user_id),
      bags: null,
      scheduledFor: null,
      driverLabel: null,
      paymentStatus: order.payment_status ?? null,
      slaRisk: sla.risk,
      slaReason: sla.reason,
      createdAt: order.created_at ?? input.now.toISOString(),
    });
  }

  for (const order of input.shopOrders.filter(isActiveShop)) {
    const sla = shopSla(order, input.now);
    orders.push({
      id: order.id,
      kind: "shop",
      status: order.state ?? "unknown",
      zip: order.zip ?? null,
      city: cityForZip(order.zip),
      customerLabel: customerLabel(order.user_id ? profiles.get(order.user_id) : null, order.user_id),
      bags: null,
      scheduledFor: null,
      driverLabel: null,
      paymentStatus: order.payment_status ?? null,
      slaRisk: sla.risk,
      slaReason: sla.reason,
      createdAt: order.created_at ?? input.now.toISOString(),
    });
  }

  orders.sort((a, b) => {
    const rank = { breach: 0, watch: 1, none: 2 };
    return rank[a.slaRisk] - rank[b.slaRisk] || b.createdAt.localeCompare(a.createdAt);
  });

  const sla = countSla(orders);
  return {
    generatedAt: input.now.toISOString(),
    activeCount: orders.length,
    byStatus: countBy(orders),
    slaWatch: sla.slaWatch,
    slaBreach: sla.slaBreach,
    orders,
    onDemand: evaluateOnDemandWindow(input.now, input.settings),
    washhq: washHqHealth(input.bags, input.now),
    drivers: driverActivity(input.shifts, input.locations, input.profiles, input.now),
  };
}
