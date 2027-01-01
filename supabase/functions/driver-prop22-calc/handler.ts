import {
  buildEarningsStatement,
  calculateProp22Period,
  healthcareEligibility,
  SEEDED_RATE_SCHEDULES,
  statementCsv,
  statementJson,
  statementMarkdown,
  type EngagedSegment,
  type RateSchedule,
} from "../../../packages/driver-compliance/src/index.ts";

export interface Caller {
  id: string;
  isAdmin: boolean;
}

export interface PeriodRow {
  driver_id: string;
  period_start: string;
  engaged_minutes: number;
}

export interface Deps {
  enabled: () => Promise<boolean>;
  caller: () => Promise<Caller | null>;
  rates: () => Promise<RateSchedule[]>;
  quarterMinutes: (driverId: string, periodStart: string, periodEnd: string) => Promise<number>;
  finalize: (row: {
    driverId: string;
    periodStart: string;
    engagedMinutes: number;
    engagedMiles: number;
    baseEarningsCents: number;
    tipsCents: number;
    floorCents: number;
    topUpCents: number;
  }) => Promise<void>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function asInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error(`${label} must be a non-negative integer`);
  return value;
}

function asSegments(value: unknown): EngagedSegment[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("segments are required");
  return value.map((row, index) => {
    if (!row || typeof row !== "object") throw new Error(`segment ${index} is invalid`);
    const item = row as Record<string, unknown>;
    if (typeof item.date !== "string") throw new Error(`segment ${index} needs a date`);
    if (typeof item.engagedMinutes !== "number" || typeof item.engagedMiles !== "number") {
      throw new Error(`segment ${index} needs engagedMinutes and engagedMiles`);
    }
    return {
      date: item.date,
      engagedMinutes: item.engagedMinutes,
      engagedMiles: item.engagedMiles,
      jurisdiction: typeof item.jurisdiction === "string" ? item.jurisdiction : undefined,
    };
  });
}

export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  if (!(await deps.enabled())) return json({ ok: false, code: "off" }, 409);
  const caller = await deps.caller();
  if (!caller) return json({ ok: false, code: "unauthorized" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json() as Record<string, unknown>;
  } catch {
    return json({ ok: false, code: "bad_request" }, 400);
  }

  const driverId = typeof body.driverId === "string" && body.driverId ? body.driverId : caller.id;
  if (driverId !== caller.id && !caller.isAdmin) return json({ ok: false, code: "forbidden" }, 403);
  if (typeof body.periodStart !== "string") return json({ ok: false, code: "bad_request", detail: "periodStart is required" }, 400);

  try {
    const schedules = await deps.rates();
    const period = calculateProp22Period({
      driverId,
      periodStart: body.periodStart,
      periodEnd: typeof body.periodEnd === "string" ? body.periodEnd : undefined,
      segments: asSegments(body.segments),
      baseEarningsCents: asInt(body.baseEarningsCents, "baseEarningsCents"),
      tipsCents: asInt(body.tipsCents, "tipsCents"),
      jurisdiction: typeof body.jurisdiction === "string" ? body.jurisdiction : undefined,
    }, schedules.length ? schedules : SEEDED_RATE_SCHEDULES);

    const quarterMinutes = await deps.quarterMinutes(driverId, period.periodStart, period.periodEnd);
    const healthcare = healthcareEligibility({
      driverId,
      asOf: period.periodEnd,
      engagedMinutes: Math.max(quarterMinutes, period.engagedMinutes),
    });
    const statement = buildEarningsStatement(period, healthcare);

    if (body.finalize === true) {
      if (!caller.isAdmin) return json({ ok: false, code: "forbidden" }, 403);
      await deps.finalize({
        driverId,
        periodStart: period.periodStart,
        engagedMinutes: period.engagedMinutes,
        engagedMiles: period.engagedMiles,
        baseEarningsCents: period.baseEarningsCents,
        tipsCents: period.tipsCents,
        floorCents: period.floorCents,
        topUpCents: period.topUpCents,
      });
    }

    const format = body.format === "markdown" || body.format === "csv" ? body.format : "json";
    return json({
      ok: true,
      finalized: body.finalize === true,
      period,
      statement,
      rendered: format === "markdown" ? statementMarkdown(statement) : format === "csv" ? statementCsv(statement) : statementJson(statement),
    });
  } catch (error) {
    return json({ ok: false, code: "bad_request", detail: error instanceof Error ? error.message : "could not calculate" }, 400);
  }
}
