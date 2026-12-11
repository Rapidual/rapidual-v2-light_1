import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useFocusEffect } from "expo-router";
import { loadUnpaidCharge, readHeldOrder, type HeldOrderRead, type UnpaidCharge } from "@/data/repo";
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
type Judgement =
  | { type: "paid" }
  | { type: "needs_card"; charge: UnpaidCharge }
  | { type: "closed"; message: string }
  | { type: "still" }
  | { type: "wait" };

/** Survives leaving the screen. Only orders the customer tried to verify. */
const verifyAttempts = new Map<string, string>();

/**
 * Home and Track share this. After the bank step, the red banner stays down
 * for that order id until paid/charged, or until the charge needs a new card.
 */
export function useChargeAttention(orderId?: string) {
  const [load, setLoad] = useState<ChargeAttentionLoad>("ready");
  const [charge, setCharge] = useState<UnpaidCharge | null>(null);
  const [phase, setPhase] = useState<VerifyCardState>(idleVerifyState);
  const [notice, setNotice] = useState<string | null>(null);
  const slow = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollStarted = useRef(0);
  const pollGen = useRef(0);
  const fallenBack = useRef(false);
  const epoch = useRef(0);
  const busyRef = useRef(false);
  const heldId = useRef<string | null>(null);
  const mounted = useRef(true);
  const calmRef = useRef<string>(VERIFY_COPY.pending);
  const seenOrder = useRef(orderId);

  const stopPoll = useCallback(() => {
    if (poll.current) clearInterval(poll.current);
    poll.current = null;
  }, []);

  useEffect(() => {
    mounted.current = true;
    calmRef.current = notice ?? VERIFY_COPY.pending;
  }, [notice]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (slow.current) clearTimeout(slow.current);
      if (poll.current) clearInterval(poll.current);
    };
  }, []);

  const clearHold = useCallback(() => {
    heldId.current = null;
    stopPoll();
  }, [stopPoll]);

  const showVerified = useCallback(() => {
    const id = heldId.current;
    if (id) verifyAttempts.delete(id);
    clearHold();
    setNotice(null);
    setLoad("ready");
    setCharge(null);
    const next = reduceVerifyCard(idleVerifyState, { type: "authenticated" });
    setPhase(next);
    announce(next.toast);
  }, [clearHold]);

  const showNeedsCard = useCallback((nextCharge: UnpaidCharge) => {
    verifyAttempts.delete(nextCharge.orderId);
    clearHold();
    setNotice(null);
    setLoad("ready");
    setPhase(idleVerifyState);
    setCharge(nextCharge);
  }, [clearHold]);

  const showClosed = useCallback((targetId: string, message: string) => {
    verifyAttempts.delete(targetId);
    clearHold();
    setLoad("ready");
    setCharge(null);
    setNotice(message);
    setPhase({ busy: false, banner: "hidden", message: null, toast: null });
  }, [clearHold]);

  const keepWaiting = useCallback((calm: string) => {
    if (fallenBack.current && calm !== VERIFY_COPY.still) return;
    if (heldId.current) verifyAttempts.set(heldId.current, calm);
    setLoad("ready");
    setCharge(null);
    setNotice(calm);
    setPhase({ busy: false, banner: "hidden", message: null, toast: null });
  }, []);

  const judge = useCallback(async (targetId: string): Promise<Judgement> => {
    let direct: HeldOrderRead = { status: "unknown" };
    try {
      direct = await readHeldOrder(targetId);
    } catch {
      direct = { status: "unknown" };
    }
    if (direct.status === "paid") return { type: "paid" };
    if (direct.status === "closed") return { type: "closed", message: direct.message };
    const loaded = await loadUnpaidCharge(targetId);
    if (direct.status === "needs_card") {
      const fromList = loaded.status === "charge" && loaded.charge.orderId === targetId ? loaded.charge : null;
      const nextCharge = direct.charge ?? fromList;
      return nextCharge ? { type: "needs_card", charge: nextCharge } : { type: "wait" };
    }
    if (direct.status === "holding") return { type: "still" };
    if (loaded.status === "error") return { type: "wait" };
    if (loaded.status === "charge" && loaded.charge.orderId === targetId) {
      if (loaded.charge.kind === "payment_needed") return { type: "needs_card", charge: loaded.charge };
      if (loaded.charge.kind === "authentication_required") return { type: "still" };
    }
    return { type: "wait" };
  }, []);

  const applyJudgement = useCallback(async (targetId: string, calm: string) => {
    const outcome = await judge(targetId);
    if (!mounted.current || heldId.current !== targetId) return outcome.type;
    if (outcome.type === "paid") {
      showVerified();
      return outcome.type;
    }
    if (outcome.type === "needs_card") {
      showNeedsCard(outcome.charge);
      return outcome.type;
    }
    if (outcome.type === "closed") {
      showClosed(targetId, outcome.message);
      return outcome.type;
    }
    keepWaiting(outcome.type === "still" && calm === VERIFY_COPY.still ? VERIFY_COPY.still : calm);
    return outcome.type;
  }, [judge, keepWaiting, showClosed, showNeedsCard, showVerified]);

  const startPoll = useCallback((targetId: string) => {
    stopPoll();
    fallenBack.current = false;
    const gen = ++pollGen.current;
    pollStarted.current = Date.now();
    poll.current = setInterval(() => {
      void (async () => {
        if (pollGen.current !== gen) return;
        if (heldId.current !== targetId) {
          stopPoll();
          return;
        }
        if (Date.now() - pollStarted.current >= POLL_BUDGET_MS) {
          pollGen.current += 1;
          fallenBack.current = true;
          calmRef.current = VERIFY_COPY.still;
          verifyAttempts.set(targetId, VERIFY_COPY.still);
          stopPoll();
          if (!mounted.current) return;
          setPhase({ busy: false, banner: "hidden", message: VERIFY_COPY.still, toast: null });
          setNotice(VERIFY_COPY.still);
          setCharge(null);
          announce(VERIFY_COPY.still);
          return;
        }
        await applyJudgement(targetId, calmRef.current);
      })();
    }, POLL_MS);
  }, [applyJudgement, stopPoll]);

  const refresh = useCallback(async () => {
    const token = ++epoch.current;
    const holding = heldId.current;
    if (!holding) setPhase(idleVerifyState);
    if (slow.current) clearTimeout(slow.current);
    if (!holding) {
      slow.current = setTimeout(() => {
        if (token === epoch.current) setLoad("loading");
      }, 250);
    }
    if (holding) {
      const outcome = await applyJudgement(holding, calmRef.current);
      if (!mounted.current || token !== epoch.current) return;
      if (slow.current) clearTimeout(slow.current);
      if (outcome !== "paid" && outcome !== "needs_card" && outcome !== "closed" && heldId.current === holding && poll.current == null) {
        startPoll(holding);
      }
      return;
    }
    const loaded = await loadUnpaidCharge(orderId);
    if (!mounted.current || token !== epoch.current) return;
    if (slow.current) clearTimeout(slow.current);
    const remembered = orderId && verifyAttempts.has(orderId)
      ? orderId
      : loaded.status === "charge" && verifyAttempts.has(loaded.charge.orderId)
        ? loaded.charge.orderId
        : null;
    if (remembered) {
      let direct: HeldOrderRead = { status: "unknown" };
      try {
        direct = await readHeldOrder(remembered);
      } catch {
        direct = { status: "unknown" };
      }
      if (!mounted.current || token !== epoch.current) return;
      if (direct.status === "holding") {
        heldId.current = remembered;
        const calm = verifyAttempts.get(remembered) ?? VERIFY_COPY.pending;
        calmRef.current = calm;
        setNotice(calm);
        setPhase({ busy: false, banner: "hidden", message: null, toast: null });
        setCharge(null);
        setLoad("ready");
        if (poll.current == null) startPoll(remembered);
        return;
      }
      verifyAttempts.delete(remembered);
      if (direct.status === "paid") {
        showVerified();
        return;
      }
      if (direct.status === "needs_card" && direct.charge) {
        showNeedsCard(direct.charge);
        return;
      }
      if (direct.status === "closed") {
        showClosed(remembered, direct.message);
        return;
      }
    }
    if (loaded.status === "error") {
      setLoad("error");
      setCharge(null);
      return;
    }
    setLoad("ready");
    setCharge(loaded.status === "charge" ? loaded.charge : null);
  }, [applyJudgement, orderId, showClosed, showNeedsCard, showVerified, startPoll]);

  useEffect(() => {
    if (seenOrder.current === orderId) return;
    seenOrder.current = orderId;
    clearHold();
    setNotice(null);
    setPhase(idleVerifyState);
  }, [clearHold, orderId]);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const releaseAndRefetch = useCallback(async (targetId: string) => {
    verifyAttempts.delete(targetId);
    clearHold();
    setNotice(null);
    setPhase(idleVerifyState);
    const outcome = await judge(targetId);
    if (!mounted.current) return;
    if (outcome.type === "paid") {
      showVerified();
      return;
    }
    if (outcome.type === "closed") {
      showClosed(targetId, outcome.message);
      return;
    }
    if (outcome.type === "needs_card") {
      showNeedsCard(outcome.charge);
      return;
    }
    verifyAttempts.delete(targetId);
    const loaded = await loadUnpaidCharge(orderId);
    if (!mounted.current) return;
    if (loaded.status === "error") {
      setLoad("error");
      setCharge(null);
      return;
    }
    setLoad("ready");
    setPhase(idleVerifyState);
    setNotice(null);
    setCharge(loaded.status === "charge" ? loaded.charge : null);
  }, [clearHold, judge, orderId, showClosed, showNeedsCard, showVerified]);

  const beginHold = useCallback(async (targetId: string, kind: HoldKind) => {
    heldId.current = targetId;
    verifyAttempts.set(targetId, VERIFY_COPY.pending);
    calmRef.current = VERIFY_COPY.pending;
    setNotice(VERIFY_COPY.pending);
    setPhase({ busy: false, banner: "hidden", message: null, toast: null });
    setCharge(null);
    announce(VERIFY_COPY.pending);
    const outcome = await applyJudgement(targetId, VERIFY_COPY.pending);
    if (!mounted.current || heldId.current !== targetId) return;
    if (outcome === "still" && kind === "verified") {
      const next = reduceVerifyCard(idleVerifyState, { type: "authenticated" });
      setPhase(next);
      setNotice(VERIFY_COPY.pending);
    }
    if (outcome === "still" || outcome === "wait") startPoll(targetId);
  }, [applyJudgement, startPoll]);

  const onVerify = useCallback(async () => {
    if (!charge || charge.kind !== "authentication_required" || busyRef.current) return;
    busyRef.current = true;
    const targetId = charge.orderId;
    setPhase((current) => reduceVerifyCard(current, { type: "start" }));
    try {
      const result = await verifyLaundryCard({ orderId: targetId });
      if (result.ok) {
        await beginHold(targetId, result.pending ? "pending" : "verified");
        return;
      }
      if (result.reason === "unavailable") {
        setNotice(result.message);
        setPhase({ busy: false, banner: "visible", message: null, toast: null });
        return;
      }
      if (result.reason === "moved") {
        await releaseAndRefetch(targetId);
        return;
      }
      if (result.reason === "needs_card") {
        setPhase((current) => reduceVerifyCard(current, { type: "missing_secret" }));
        const saved = await fixUnpaidCharge(targetId);
        if (saved.ok) {
          await beginHold(targetId, saved.pending ? "pending" : "verified");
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
  }, [beginHold, charge, releaseAndRefetch]);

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
