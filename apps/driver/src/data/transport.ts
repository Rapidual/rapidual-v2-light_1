import { isNoSignal, type ActionTransport, type ApplyResult, type DriverAction, type ServerSnapshot } from "@rapidual/driver-offline";
import { saidWhy } from "../saidWhy";
import { supabase } from "../supabase";

const SENT: ApplyResult = { result: "sent" };
const RETRY: ApplyResult = { result: "retry" };

type Failure = { message?: string; code?: string; status?: number | string; statusCode?: string };

function failed(error: Failure, status?: number): ApplyResult {
  if (isNoSignal(error, status)) return { result: "retry", busy: (status ?? 0) >= 500 };
  return { result: "conflict", kind: "refused", message: saidWhy(error) };
}

async function inspectStop(stopId: string): Promise<ServerSnapshot | "offline"> {
  const { data, error, status } = await supabase
    .from("stops")
    .select("id, status, assigned_driver_id, order_id")
    .eq("id", stopId)
    .maybeSingle();
  if (error) return isNoSignal(error, status) ? "offline" : { stop: null };
  if (!data) return { stop: null };
  let orderCanceled = false;
  if (data.order_id) {
    const order = await supabase.rpc("staff_orders", { p_orders: [data.order_id] });
    const row = Array.isArray(order.data) ? (order.data[0] as { canceled?: boolean; status?: string } | undefined) : undefined;
    orderCanceled = row?.canceled === true || row?.status === "canceled";
  }
  return {
    stop: {
      id: data.id as string,
      status: data.status as "pending" | "enroute" | "completed" | "exception",
      assignedDriverId: (data.assigned_driver_id as string | null) ?? null,
      orderCanceled,
    },
  };
}

async function inspectBag(tag: string): Promise<ServerSnapshot | "offline"> {
  const { data, error, status } = await supabase.from("bags").select("tag_id, custody, order_id").ilike("tag_id", tag.trim()).maybeSingle();
  if (error) return isNoSignal(error, status) ? "offline" : { bag: null };
  if (!data) return { bag: null };
  return { bag: { tag: data.tag_id as string, custody: data.custody as never, orderId: (data.order_id as string | null) ?? null } };
}

async function changeStop(stopId: string, patch: Record<string, unknown>): Promise<ApplyResult> {
  const { data, error, status } = await supabase.from("stops").update(patch).eq("id", stopId).select("id");
  if (error) return failed(error, status);
  return data && data.length > 0 ? SENT : { result: "conflict", kind: "reassigned", message: "This stop isn't on your route anymore." };
}

async function sendPhoto(action: Extract<DriverAction, { type: "proof_photo" }>): Promise<ApplyResult> {
  let bytes: ArrayBuffer;
  try {
    bytes = await (await fetch(action.uri)).arrayBuffer();
  } catch {
    return { result: "conflict", kind: "refused", message: "The photo is gone from this phone. Take another one." };
  }
  const upload = await supabase.storage.from("custody-photos").upload(action.path, bytes, { contentType: "image/jpeg" });
  const there = upload.error && /exists|duplicate/i.test(upload.error.message);
  if (upload.error && !there) return failed(upload.error as Failure);
  if (action.orderId && action.stage) {
    const row = { order_id: action.orderId, stage: action.stage, storage_path: action.path, captured_by: "driver" };
    const known = there ? await supabase.from("custody_photos").select("id").eq("storage_path", action.path).limit(1) : null;
    if (known?.error) return failed(known.error, known.status);
    if (!known?.data?.length) {
      const { error, status } = await supabase.from("custody_photos").insert(row);
      if (error) return failed(error, status);
    }
  }
  return changeStop(action.stopId, { proof_photo_path: action.path });
}

async function applyAction(action: DriverAction): Promise<ApplyResult> {
  switch (action.type) {
    case "arrived": {
      const { error } = await supabase.functions.invoke("record-stop-event", {
        body: {
          events: [
            {
              stop_id: action.stopId,
              kind: "arrive",
              source: action.source,
              client_event_id: `arrived:${action.stopId}:${action.observedAt}`,
              observed_at: action.observedAt,
              lat: action.lat,
              lng: action.lng,
              queued: true,
            },
          ],
        },
      });
      if (error && error.name !== "FunctionsHttpError") return RETRY;
      return changeStop(action.stopId, { status: "enroute" });
    }
    case "stop_status":
      return changeStop(action.stopId, { status: action.to });
    case "stop_problem":
      return changeStop(action.stopId, { status: "exception", exception: action.exception, exception_note: action.note });
    case "bag_scan": {
      const { error, status } = await supabase.from("stop_scans").insert({ stop_id: action.stopId, tag_id: action.tag.trim() });
      return !error || error.code === "23505" ? SENT : failed(error, status);
    }
    case "proof_photo":
      return sendPhoto(action);
    case "washhq_intake": {
      const { data, error, status } = await supabase.from("bags").select("id, custody").ilike("tag_id", action.tag.trim()).maybeSingle();
      if (error) return failed(error, status);
      if (!data) return { result: "conflict", kind: "refused", message: "Unknown bag tag" };
      if (data.custody !== "picked_up" && data.custody !== "tagged") return SENT;
      const updated = await supabase.from("bags").update({ custody: "at_washhq" }).eq("id", data.id);
      return updated.error ? failed(updated.error, updated.status) : SENT;
    }
    case "washhq_handoff": {
      const { data, error, status } = await supabase.from("bags").select("id, custody").ilike("tag_id", action.tag.trim()).maybeSingle();
      if (error) return failed(error, status);
      if (!data) return { result: "conflict", kind: "refused", message: "Unknown bag tag" };
      if (data.custody === "ready" || data.custody === "out_for_delivery") return SENT;
      const updated = await supabase.from("bags").update({ custody: "ready" }).eq("id", data.id);
      return updated.error ? failed(updated.error, updated.status) : SENT;
    }
    case "gps_breadcrumb": {
      const { error } = await supabase.rpc("heartbeat", {
        p_lat: action.lat,
        p_lng: action.lng,
        p_heading: action.heading,
        p_accuracy_m: action.accuracyM,
      });
      return error ? RETRY : SENT;
    }
  }
}

export const driverTransport: ActionTransport = {
  async inspect(_userId, action) {
    try {
      if (action.type === "gps_breadcrumb") return {};
      if (action.type === "washhq_intake" || action.type === "washhq_handoff") return inspectBag(action.tag);
      if ("stopId" in action) return inspectStop(action.stopId);
      return {};
    } catch {
      return "offline";
    }
  },
  async apply(userId, action) {
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user.id !== userId) return RETRY;
      return await applyAction(action);
    } catch {
      return RETRY;
    }
  },
};
