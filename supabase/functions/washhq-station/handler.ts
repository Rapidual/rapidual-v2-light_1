import {
  advanceBag,
  applyCostAdjustment,
  bagTagPrintHtml,
  careFlagsFromPreferences,
  customerInitials,
  defaultWashCostCents,
  dueBackAt,
  isBagStage,
  isBagTag,
  orderShortCode,
  parseScanPayload,
  scanAdvanceTarget,
  slaBand,
  type BagStage,
} from "../../../packages/washhq-ops/src/index.ts";

export interface StationBag {
  bagId: string;
  tagId: string;
  orderId: string;
  seq: number;
  bagCount: number;
  custody: string;
  recorded: boolean;
  stage: BagStage;
  heldFrom: BagStage | null;
  binCode: string | null;
  operatorId: string | null;
  washCostCents: number;
  slaDueAt: string;
  pickupAt: string;
  rewashCount: number;
  customerName: string | null;
  preferences: unknown;
  scheduledFor: string;
}

export interface StationBin {
  code: string;
  label: string;
  capacity: number;
  active: boolean;
  occupied: number;
}

export interface StationDeps {
  now: () => Date;
  enabled: () => Promise<boolean>;
  caller: () => Promise<{ id: string; isWashhq: boolean; isAdmin: boolean } | null>;
  findBagByTag: (tagId: string) => Promise<StationBag | null>;
  listQueue: () => Promise<StationBag[]>;
  listBins: () => Promise<StationBin[]>;
  saveState: (bag: StationBag, event: {
    fromStage: string | null;
    toStage: string;
    binCode: string | null;
    operatorId: string;
    washCostCents: number;
    note: string | null;
  }) => Promise<void>;
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const PLANT_CUSTODY = new Set(["at_washhq", "counted", "washing", "ready"]);

function staff(caller: { isWashhq: boolean; isAdmin: boolean } | null): boolean {
  return Boolean(caller && (caller.isWashhq || caller.isAdmin));
}

function withSla(bag: StationBag): StationBag {
  if (bag.slaDueAt) return bag;
  const due = dueBackAt(bag.pickupAt || bag.scheduledFor);
  return { ...bag, slaDueAt: Number.isNaN(due.getTime()) ? bag.scheduledFor : due.toISOString() };
}

function publicBag(bag: StationBag, now: Date) {
  const live = withSla(bag);
  return {
    bagId: live.bagId,
    tagId: live.tagId,
    orderId: live.orderId,
    seq: live.seq,
    bagCount: live.bagCount,
    recorded: live.recorded,
    stage: live.stage,
    heldFrom: live.heldFrom,
    binCode: live.binCode,
    operatorId: live.operatorId,
    washCostCents: live.washCostCents,
    slaDueAt: live.slaDueAt,
    pickupAt: live.pickupAt,
    rewashCount: live.rewashCount,
    customerInitials: customerInitials(live.customerName),
    orderShortCode: orderShortCode(live.orderId),
    careFlags: careFlagsFromPreferences(live.preferences),
    sla: slaBand(now, live.slaDueAt, live.stage),
  };
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

async function loadTaggedBag(deps: StationDeps, body: Record<string, unknown>): Promise<StationBag | Response> {
  const tagId = parseScanPayload(typeof body.tagId === "string" ? body.tagId : "");
  if (!isBagTag(tagId)) return json({ ok: false, message: "Scan a bag tag" }, 400);
  const bag = await deps.findBagByTag(tagId);
  if (!bag) return json({ ok: false, message: "Unknown bag tag" }, 404);
  if (!PLANT_CUSTODY.has(bag.custody) && bag.stage !== "driver_handoff") {
    return json({ ok: false, message: "This bag is not at WashHQ yet" }, 409);
  }
  return withSla(bag);
}

export async function handleStation(req: Request, deps: StationDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "POST only" }, 405);

  const caller = await deps.caller();
  if (!staff(caller) || !caller) return json({ ok: false, message: "WashHQ staff only" }, 403);

  const body = await readBody(req);
  const action = typeof body.action === "string" ? body.action : "";
  const enabled = await deps.enabled();
  if (action === "status") {
    return json({ ok: true, enabled, role: caller.isAdmin ? "admin" : "washhq" });
  }
  if (!enabled) return json({ ok: false, code: "station_off", message: "WashHQ station is off" }, 403);

  const now = deps.now();

  if (action === "queue") {
    const [bags, bins] = await Promise.all([deps.listQueue(), deps.listBins()]);
    const live = bags.map((bag) => publicBag(bag, now));
    return json({
      ok: true,
      bags: live,
      bins,
      alerts: live.filter((bag) => bag.sla === "overdue" || bag.sla === "warning"),
      costCents: live.reduce((sum, bag) => sum + bag.washCostCents, 0),
    });
  }

  if (action === "bins") {
    return json({ ok: true, bins: await deps.listBins() });
  }

  const loaded = await loadTaggedBag(deps, body);
  if (loaded instanceof Response) return loaded;
  const bag = loaded;

  if (action === "tag") {
    return json({
      ok: true,
      html: bagTagPrintHtml({
        bagId: bag.bagId,
        tagId: bag.tagId,
        orderShortCode: orderShortCode(bag.orderId),
        customerInitials: customerInitials(bag.customerName),
        seq: bag.seq,
        bagCount: bag.bagCount,
        careFlags: careFlagsFromPreferences(bag.preferences),
        dueBackAt: bag.slaDueAt,
      }),
      bag: publicBag(bag, now),
    });
  }

  if (action === "scan") {
    if (!bag.recorded) {
      const next: StationBag = {
        ...bag,
        recorded: true,
        stage: "intake",
        operatorId: caller.id,
        washCostCents: bag.washCostCents || defaultWashCostCents(0),
      };
      await deps.saveState(next, {
        fromStage: null,
        toStage: "intake",
        binCode: null,
        operatorId: caller.id,
        washCostCents: next.washCostCents,
        note: "Intake scan",
      });
      return json({ ok: true, bag: publicBag(next, now) });
    }
    const to = scanAdvanceTarget(bag.stage);
    if (!to) return json({ ok: false, message: "This bag needs an exception action, not a scan" }, 409);
    if (to === "staged_bin" && !bag.binCode && typeof body.binCode !== "string") {
      return json({ ok: false, message: "Assign a staging bin before this bag can wait for a driver" }, 409);
    }
    return finishMove(deps, caller.id, bag, to, body, now);
  }

  if (action === "advance") {
    const to = typeof body.to === "string" && isBagStage(body.to) ? body.to : null;
    if (!to) return json({ ok: false, message: "Choose the next plant stage" }, 400);
    return finishMove(deps, caller.id, bag, to, body, now);
  }

  if (action === "hold") return finishMove(deps, caller.id, bag, "hold_damage_check", body, now);
  if (action === "rewash") return finishMove(deps, caller.id, bag, "rewash_required", body, now);
  if (action === "resume") {
    if (!bag.heldFrom) return json({ ok: false, message: "This bag is not on a damage hold" }, 409);
    return finishMove(deps, caller.id, bag, bag.heldFrom, body, now);
  }

  if (action === "assign_bin") {
    const binCode = typeof body.binCode === "string" ? body.binCode.trim().toUpperCase() : "";
    const bins = await deps.listBins();
    const bin = bins.find((row) => row.code === binCode && row.active);
    if (!bin) return json({ ok: false, message: "Unknown staging bin" }, 400);
    if (bin.occupied >= bin.capacity && bag.binCode !== bin.code) {
      return json({ ok: false, message: "That bin is full" }, 409);
    }
    if (bag.stage === "staged_bin") {
      const next = { ...bag, recorded: true, binCode: bin.code, operatorId: caller.id };
      await deps.saveState(next, {
        fromStage: bag.stage,
        toStage: bag.stage,
        binCode: bin.code,
        operatorId: caller.id,
        washCostCents: bag.washCostCents,
        note: "Reassigned staging bin",
      });
      return json({ ok: true, bag: publicBag(next, now) });
    }
    if (bag.stage !== "qc_check") return json({ ok: false, message: "Assign a bin after QC check" }, 409);
    return finishMove(deps, caller.id, bag, "staged_bin", { ...body, binCode: bin.code }, now);
  }

  if (action === "record_cost") {
    const cents = Number(body.cents);
    const note = typeof body.note === "string" ? body.note : "";
    const adjusted = applyCostAdjustment(bag.washCostCents, cents, note);
    if (!adjusted.ok) return json({ ok: false, message: adjusted.reason }, 400);
    const next = { ...bag, recorded: true, washCostCents: adjusted.cents, operatorId: caller.id };
    await deps.saveState(next, {
      fromStage: bag.recorded ? bag.stage : null,
      toStage: bag.stage,
      binCode: bag.binCode,
      operatorId: caller.id,
      washCostCents: adjusted.cents,
      note,
    });
    return json({ ok: true, bag: publicBag(next, now) });
  }

  return json({ ok: false, message: "Unknown station action" }, 400);
}

async function finishMove(
  deps: StationDeps,
  operatorId: string,
  bag: StationBag,
  to: BagStage,
  body: Record<string, unknown>,
  now: Date,
): Promise<Response> {
  if (!bag.recorded) return json({ ok: false, message: "Scan the bag in at intake first" }, 409);
  const moved = advanceBag({
    from: bag.stage,
    to,
    heldFrom: bag.heldFrom,
    currentBin: bag.binCode,
    binCode: typeof body.binCode === "string" ? body.binCode : bag.binCode,
  });
  if (!moved.ok) return json({ ok: false, message: moved.reason }, 409);

  let rewashCount = bag.rewashCount;
  let washCostCents = bag.washCostCents || defaultWashCostCents(rewashCount);
  if (moved.to === "rewash_required") {
    rewashCount += 1;
    washCostCents = defaultWashCostCents(rewashCount);
  }

  const next: StationBag = {
    ...bag,
    recorded: true,
    stage: moved.to,
    heldFrom: moved.heldFrom,
    binCode: moved.binCode,
    operatorId,
    washCostCents,
    rewashCount,
  };
  await deps.saveState(next, {
    fromStage: bag.stage,
    toStage: moved.to,
    binCode: moved.binCode,
    operatorId,
    washCostCents,
    note: typeof body.note === "string" ? body.note : null,
  });
  return json({ ok: true, bag: publicBag(next, now) });
}
