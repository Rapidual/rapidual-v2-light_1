import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useFocusEffect } from "expo-router";
import { loadUnpaidCharge, type UnpaidCharge, type UnpaidChargeLoad } from "@/data/repo";
import { fixUnpaidCharge, verifyLaundryCard } from "@/lib/payments";
import { idleVerifyState, reduceVerifyCard, VERIFY_COPY, type VerifyCardState } from "@/lib/verifyCardMachine";

export type ChargeAttentionLoad = "loading" | "ready" | "error";

const POLL_MS = 3000;
const POLL_BUDGET_MS = 60_000;

function announce(message: string | null): void {
  if (!message) return;
  AccessibilityInfo.announceForAccessibility(message);
}

type HoldKind = "verified" | "pending";

/**
 * Home and Track share this. After the bank step, the red banner stays down
 * while we poll the order. A focus in that window does not bring it back.
 */
export function useChargeAttention(orderId?: string) {
  const [load, setLoad] = useState<ChargeAttentionLoad>("ready");
  const [charge, setCharge] = useState<UnpaidCharge | null>(null);
  const [phase, setPhase] = useState<VerifyCardState>(idleVerifyState);
  const [notice, setNotice] = useState<string | null>(null);
  const slow = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollStarted = useRef(0);
  const epoch = useRef(0);
  const busyRef = useRef(false);
  const heldId = useRef<string | null>(null);
  const mounted = useRef(true);

  const stopPoll = useCallback(() => {
    if (poll.current) clearInterval(poll.current);
    poll.current = null;
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (slow.current) clearTimeout(slow.current);
      if (poll.current) clearInterval(poll.current);
    };
  }, []);

  const releaseHold = useCallback((loaded: UnpaidChargeLoad) => {
    heldId.current = null;
    stopPoll();
    setNotice(null);
    setLoad("ready");
    setCharge(loaded.status === "charge" ? loaded.charge : null);
    const next = reduceVerifyCard(idleVerifyState, { type: "authenticated" });
    setPhase(next);
    announce(next.toast);
  }, [stopPoll]);

  const stillHolding = useCallback((loaded: UnpaidChargeLoad, targetId: string): boolean => {
    return loaded.status === "charge"
      && loaded.charge.orderId === targetId
      && loaded.charge.kind === "authentication_required";
  }, []);

  const refresh = useCallback(async () => {
    const token = ++epoch.current;
    const holding = heldId.current != null;
    if (!holding) setPhase(idleVerifyState);
    if (slow.current) clearTimeout(slow.current);
    if (!holding) {
      slow.current = setTimeout(() => {
        if (token === epoch.current) setLoad("loading");
      }, 250);
    }
    const loaded = await loadUnpaidCharge(orderId);
    if (!mounted.current || token !== epoch.current) return;
    if (slow.current) clearTimeout(slow.current);
    const targetId = heldId.current;
    if (targetId) {
      if (loaded.status === "error" || stillHolding(loaded, targetId)) {
        setLoad("ready");
        setCharge(null);
        return;
      }
      releaseHold(loaded);
      return;
    }
    if (loaded.status === "error") {
      setLoad("error");
      setCharge(null);
      return;
    }
    setLoad("ready");
    setCharge(loaded.status === "charge" ? loaded.charge : null);
  }, [orderId, releaseHold, stillHolding]);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const hideIfStillVerifying = useCallback(async (targetId: string) => {
    const token = ++epoch.current;
    const loaded = await loadUnpaidCharge(orderId);
    if (!mounted.current || token !== epoch.current) return;
    if (stillHolding(loaded, targetId)) {
      setCharge(null);
      setLoad("ready");
      return;
    }
    releaseHold(loaded);
  }, [orderId, releaseHold, stillHolding]);

  const startPoll = useCallback((targetId: string) => {
    stopPoll();
    pollStarted.current = Date.now();
    poll.current = setInterval(() => {
      void (async () => {
        if (heldId.current !== targetId) {
          stopPoll();
          return;
        }
        if (Date.now() - pollStarted.current >= POLL_BUDGET_MS) {
          stopPoll();
          if (!mounted.current) return;
          setPhase({ busy: false, banner: "hidden", message: VERIFY_COPY.still, toast: null });
          setNotice(VERIFY_COPY.still);
          setCharge(null);
          announce(VERIFY_COPY.still);
          return;
        }
        const loaded = await loadUnpaidCharge(orderId);
        if (!mounted.current || heldId.current !== targetId) return;
        if (loaded.status === "error" || stillHolding(loaded, targetId)) return;
        releaseHold(loaded);
      })();
    }, POLL_MS);
  }, [orderId, releaseHold, stillHolding, stopPoll]);

  const beginHold = useCallback(async (targetId: string, kind: HoldKind) => {
    heldId.current = targetId;
    if (kind === "pending") {
      const next = reduceVerifyCard(idleVerifyState, { type: "pending" });
      setPhase(next);
      setNotice(VERIFY_COPY.pending);
      announce(VERIFY_COPY.pending);
    } else {
      const next = reduceVerifyCard(idleVerifyState, { type: "authenticated" });
      setPhase(next);
      setNotice(VERIFY_COPY.pending);
      announce(VERIFY_COPY.pending);
    }
    await hideIfStillVerifying(targetId);
    if (heldId.current === targetId) startPoll(targetId);
  }, [hideIfStillVerifying, startPoll]);

  const onVerify = useCallback(async () => {
    if (!charge || charge.kind !== "authentication_required" || busyRef.current) return;
    busyRef.current = true;
    const targetId = charge.orderId;
    setPhase((current) => reduceVerifyCard(current, { type: "start" }));
    try {
      const result = await verifyLaundryCard({ orderId: targetId });
      if (result.ok && result.pending) {
        await beginHold(targetId, "pending");
        return;
      }
      if (result.ok) {
        await beginHold(targetId, "verified");
        return;
      }
      if (result.reason === "needs_card") {
        setPhase((current) => reduceVerifyCard(current, { type: "missing_secret" }));
        const saved = await fixUnpaidCharge(targetId);
        if (saved.ok && saved.pending) {
          await beginHold(targetId, "pending");
          return;
        }
        if (saved.ok) {
          const next = reduceVerifyCard(idleVerifyState, { type: "card_updated" });
          setPhase(next);
          announce(next.toast);
          await hideIfStillVerifying(targetId);
          return;
        }
        const canceled = /cancel/i.test(saved.message);
        const next = reduceVerifyCard(
          idleVerifyState,
          canceled
            ? { type: "canceled" }
            : saved.code === "network"
              ? { type: "network" }
              : { type: "card_update_failed", message: saved.message },
        );
        setPhase(next);
        announce(next.message);
        return;
      }
      const next = reduceVerifyCard(
        idleVerifyState,
        result.reason === "canceled"
          ? { type: "canceled" }
          : result.reason === "network"
            ? { type: "network" }
            : { type: "failed", message: result.message },
      );
      setPhase(next);
      announce(next.message);
    } finally {
      busyRef.current = false;
    }
  }, [beginHold, charge, hideIfStillVerifying]);

  const onUpdateCard = useCallback(async () => {
    if (!charge || busyRef.current) return;
    busyRef.current = true;
    setPhase((current) => ({ ...current, busy: true, message: null }));
    try {
      await fixUnpaidCharge(charge.orderId);
    } finally {
      busyRef.current = false;
      const token = ++epoch.current;
      setPhase(idleVerifyState);
      const loaded = await loadUnpaidCharge(orderId);
      if (!mounted.current || token !== epoch.current) return;
      if (loaded.status === "error") {
        setLoad("error");
        setCharge(null);
      } else {
        setLoad("ready");
        setCharge(loaded.status === "charge" ? loaded.charge : null);
      }
    }
  }, [charge, orderId]);

  return {
    load,
    charge: phase.banner === "hidden" ? null : charge,
    busy: phase.busy,
    message: phase.message,
    toast: phase.toast,
    notice,
    refresh,
    onVerify,
    onUpdateCard,
  };
}
