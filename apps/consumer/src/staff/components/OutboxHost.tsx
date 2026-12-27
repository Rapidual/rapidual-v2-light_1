import { useEffect } from "react";
import { AppState } from "react-native";
import { RETRY_MS, useOps } from "@/staff/store/manifest";
import { useOutbox } from "@/staff/store/outbox";
import { useOnReconnect } from "@/store/online";
import { useSession } from "@/store/session";

/**
 * Sends what a driver did without signal, from any screen: every few seconds, the moment the connection
 * is back, and when the app comes to the front. Switching to ordering, or closing the app in a parking
 * garage, doesn't leave a delivery behind on the phone.
 */
export function OutboxHost() {
  const userId = useSession((s) => s.session?.user.id ?? null);
  const waiting = useOutbox((s) => userId !== null && s.items.some((i) => i.userId === userId));
  const send = (now: boolean) => {
    // Opened somewhere else, so the route isn't loaded. Loading it sends what's waiting.
    if (useOps.getState().live) void useOps.getState().sendPending(now);
    else void useOps.getState().hydrate();
  };
  useOnReconnect(() => { if (waiting) send(true); });
  useEffect(() => {
    if (!waiting) return;
    send(false);
    const every = setInterval(() => send(false), RETRY_MS);
    const front = AppState.addEventListener("change", (state) => { if (state === "active") send(true); });
    return () => { clearInterval(every); front.remove(); };
  }, [waiting]);
  return null;
}
