import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { driverChannel, DRIVER_LOCATION_EVENT, pacificDate, type DriverLocationPayload } from "@rapidual/shared";
import { LOCATION_FRESH_MS, readDriverLocation } from "@rapidual/utils";
import { fetchJobDriver, fetchOrderFees } from "@/data/onDemand";
import { JOB_POLL_MS } from "@/hooks/useOnDemand";
import { useLaundryTracking } from "@/data/laundryTracking";
import { fetchTrack, isEnRoute, legDate, type TrackedOrder } from "@/data/track";
import { see, seen } from "@/lib/seen";
import { useOnReconnect } from "@/store/online";
import { watchOrder } from "@/lib/orderChannel";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

export type TrackState = { status: "loading" | "missing" | "error"; order: null } | { status: "ready"; order: TrackedOrder };

/** The order as this phone last saw it, while the new answer is on its way. */
function known(id: string): TrackState {
  const order = seen<TrackedOrder>(`track:${id}`);
  return order ? { status: "ready", order } : { status: "loading", order: null };
}
/** Loads the order they're most likely to open next, so Track opens on it. */
export async function readyTrack(id: string): Promise<void> {
  if (seen(`track:${id}`)) return;
  const read = await fetchTrack(id);
  if (read.status === "ready") see(`track:${id}`, read.order);
}

/**
 * One order, read again on every change the server broadcasts, plus the
 * driver's live position while they are on the way. A position comes only from
 * the driver's GPS, and stops being live after two minutes without a new one.
 */
export function useTrackedOrder(id: string) {
  const [state, setState] = useState<TrackState>(() => known(id));
  const [live, setLive] = useState<DriverLocationPayload | null>(null);
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    const read = await fetchTrack(id);
    if (read.status === "ready") see(`track:${id}`, read.order);
    if (mine !== turn.current) return;
    setState((now) => {
      if (read.status === "ready") return { status: "ready", order: read.order };
      // A failed refresh keeps the order already on screen.
      if (read.status === "error" && now.status === "ready") return now;
      return { status: read.status, order: null };
    });
  }, [id]);

  useEffect(() => {
    setState(known(id));
    void refresh();
    const stop = watchOrder(id, () => { void refresh(); });
    return () => {
      turn.current += 1;
      stop();
    };
  }, [id, refresh]);

  // Once it's on, the server answers this for one customer at a time, so the shared channel isn't joined at all.
  const today = state.order !== null && legDate(state.order) === pacificDate(new Date());
  const { on: asked, tracking, heardAt } = useLaundryTracking(today ? id : null);

  useOnReconnect(() => { void refresh(); });

  const routeId = state.order?.routeId ?? "";
  const follow = !asked && Boolean(routeId) && state.order !== null && isEnRoute(state.order.stage);

  // A driver on an on-demand trip isn't on the route's shared channel. This order's
  // own customer asks for their position, and the server checks it's theirs to see.
  const [ownTrip, setOwnTrip] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!follow) return;
    let live = true;
    void fetchOrderFees(id).then((f) => { if (live) setOwnTrip(f?.returnOnDemand ? f.jobId : null); });
    return () => { live = false; };
  }, [follow, id]);
  useEffect(() => {
    if (!follow || !ownTrip) return;
    let live = true;
    const read = async () => {
      const at = (await fetchJobDriver(ownTrip))?.at ?? null;
      if (live) setLive(at ? { ...at, gps: true, nextOrderId: id } : null);
    };
    void read();
    const timer = setInterval(() => void read(), JOB_POLL_MS);
    return () => {
      live = false;
      setLive(null);
      clearInterval(timer);
    };
  }, [follow, id, ownTrip]);

  // A denied or timed-out join leaves `live` null, so the screen says there is
  // no live location. It does not retry in a loop.
  useEffect(() => {
    if (!follow || ownTrip !== null) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let logged = false;
    let stale: ReturnType<typeof setTimeout> | null = null;
    void (async () => {
      await authorizeRealtime();
      if (cancelled) return;
      channel = supabase
        .channel(driverChannel(routeId), { config: { private: true, broadcast: { self: false } } })
        .on("broadcast", { event: DRIVER_LOCATION_EVENT }, ({ payload }) => {
          const fix = readDriverLocation(payload);
          if (!fix || cancelled) return;
          setLive(fix);
          if (stale) clearTimeout(stale);
          stale = setTimeout(() => setLive(null), LOCATION_FRESH_MS);
        });
      channel.subscribe((status) => {
        if (logged || (status !== "CHANNEL_ERROR" && status !== "TIMED_OUT")) return;
        logged = true;
        console.warn("Route location channel closed; no live location to show.");
      });
    })();
    return () => {
      cancelled = true;
      setLive(null);
      if (stale) clearTimeout(stale);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [follow, ownTrip, routeId]);

  const near: DriverLocationPayload | null = tracking?.at ? { ...tracking.at, gps: true, nextOrderId: id } : null;
  return { ...state, live: asked ? near : follow ? live : null, tracking, /** Null while positions come over the route's own channel. */ heardAt: asked ? heardAt : null, refresh };
}
