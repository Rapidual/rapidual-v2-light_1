import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { loadEarnings } from "@/staff/data/earnings";
import type { EarningsReport } from "@/staff/lib/earnings";
import { ocTimeLabel } from "@/staff/lib/ocDate";

export function useEarningsReport(from: string, to: string) {
  const [report, setReport] = useState<EarningsReport | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [skeleton, setSkeleton] = useState(false);
  const announced = useRef(false);

  const load = useCallback(async (mode: "initial" | "refresh") => {
    if (mode === "refresh") setRefreshing(true);
    else setPhase((current) => (current === "ready" ? current : "loading"));
    const result = await loadEarnings(from, to);
    if (result.ok) {
      setReport(result.report);
      setFetchedAt(result.fetchedAt);
      setPhase("ready");
      setOffline(false);
      setMessage(null);
    } else if (result.cached) {
      setReport(result.cached.report);
      setFetchedAt(result.cached.fetchedAt);
      setPhase("ready");
      setOffline(result.offline);
      setMessage(result.message);
    } else {
      setReport(null);
      setPhase("error");
      setOffline(result.offline);
      setMessage(result.message);
    }
    setRefreshing(false);
  }, [from, to]);

  useFocusEffect(useCallback(() => {
    void load("initial");
  }, [load]));

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void load("refresh");
    });
    return () => sub.remove();
  }, [load]);

  useEffect(() => {
    if (phase !== "loading" || report) {
      setSkeleton(false);
      return;
    }
    const timer = setTimeout(() => setSkeleton(true), 250);
    return () => clearTimeout(timer);
  }, [phase, report]);

  useEffect(() => {
    if (offline && report && fetchedAt && !announced.current) {
      announced.current = true;
      AccessibilityInfo.announceForAccessibility(
        `You're offline. Showing saved earnings, last updated ${ocTimeLabel(fetchedAt)}.`,
      );
    }
    if (!offline) announced.current = false;
  }, [offline, report, fetchedAt]);

  return {
    report,
    fetchedAt,
    phase,
    message,
    offline,
    refreshing,
    skeleton,
    reload: () => load("refresh"),
  };
}
