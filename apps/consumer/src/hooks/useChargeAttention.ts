import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useFocusEffect } from "expo-router";
import { loadUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { fixUnpaidCharge, verifyLaundryCard } from "@/lib/payments";
import { idleVerifyState, reduceVerifyCard, type VerifyCardState } from "@/lib/verifyCardMachine";

export type ChargeAttentionLoad = "loading" | "ready" | "error";

function announce(message: string | null): void {
  if (!message) return;
  AccessibilityInfo.announceForAccessibility(message);
}

/**
 * Home and Track share this. A successful bank check hides the banner for this
 * visit even if the webhook has not moved the order off authentication_required yet.
 * The next focus loads the row again.
 */
export function useChargeAttention(orderId?: string) {
  const [load, setLoad] = useState<ChargeAttentionLoad>("ready");
  const [charge, setCharge] = useState<UnpaidCharge | null>(null);
  const [phase, setPhase] = useState<VerifyCardState>(idleVerifyState);
  const slow = useRef<ReturnType<typeof setTimeout> | null>(null);
  const epoch = useRef(0);

  useEffect(() => () => {
    if (slow.current) clearTimeout(slow.current);
  }, []);

  const refresh = useCallback(async () => {
    const token = ++epoch.current;
    setPhase(idleVerifyState);
    if (slow.current) clearTimeout(slow.current);
    slow.current = setTimeout(() => {
      if (token === epoch.current) setLoad("loading");
    }, 250);
    const loaded = await loadUnpaidCharge(orderId);
    if (token !== epoch.current) return;
    if (slow.current) clearTimeout(slow.current);
    if (loaded.status === "error") {
      setLoad("error");
      setCharge(null);
      return;
    }
    setLoad("ready");
    setCharge(loaded.status === "charge" ? loaded.charge : null);
  }, [orderId]);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const hideIfStillVerifying = useCallback(async (targetId: string) => {
    const token = ++epoch.current;
    const loaded = await loadUnpaidCharge(orderId);
    if (token !== epoch.current) return;
    if (loaded.status === "charge") {
      const same = loaded.charge.orderId === targetId && loaded.charge.kind === "authentication_required";
      setCharge(same ? null : loaded.charge);
    } else {
      setCharge(null);
    }
    setLoad("ready");
  }, [orderId]);

  const onVerify = useCallback(async () => {
    if (!charge || charge.kind !== "authentication_required" || phase.busy) return;
    const targetId = charge.orderId;
    setPhase((current) => reduceVerifyCard(current, { type: "start" }));
    const result = await verifyLaundryCard({ orderId: targetId, clientSecret: charge.clientSecret });
    if (result.ok) {
      const next = reduceVerifyCard(idleVerifyState, { type: "authenticated" });
      setPhase(next);
      announce(next.toast);
      await hideIfStillVerifying(targetId);
      return;
    }
    if (result.reason === "needs_card") {
      setPhase((current) => reduceVerifyCard(current, { type: "missing_secret" }));
      const saved = await fixUnpaidCharge(targetId);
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
  }, [charge, hideIfStillVerifying, phase.busy]);

  const onUpdateCard = useCallback(async () => {
    if (!charge || phase.busy) return;
    setPhase((current) => ({ ...current, busy: true, message: null }));
    try {
      await fixUnpaidCharge(charge.orderId);
    } finally {
      const token = ++epoch.current;
      setPhase(idleVerifyState);
      const loaded = await loadUnpaidCharge(orderId);
      if (token !== epoch.current) return;
      if (loaded.status === "error") {
        setLoad("error");
        setCharge(null);
      } else {
        setLoad("ready");
        setCharge(loaded.status === "charge" ? loaded.charge : null);
      }
    }
  }, [charge, orderId, phase.busy]);

  return {
    load,
    charge: phase.banner === "hidden" ? null : charge,
    busy: phase.busy,
    message: phase.message,
    toast: phase.toast,
    refresh,
    onVerify,
    onUpdateCard,
  };
}
