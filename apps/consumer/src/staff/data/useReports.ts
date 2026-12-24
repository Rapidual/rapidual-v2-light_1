import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { fetchReports, setReportResolved, type ProblemReport } from "@/staff/data/reports";

/** The admin's report list for one filter. Reads again every time the tab opens. */
export function useReports(resolved: boolean) {
  const [reports, setReports] = useState<ProblemReport[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    const read = await fetchReports(resolved);
    // Switching filters fast must not put one list under the other's heading.
    if (mine !== request.current) return;
    setMessage(read.ok ? null : read.message);
    if (read.ok) setReports(read.reports);
    setStatus(read.ok ? "ready" : "error");
  }, [resolved]);

  useFocusEffect(useCallback(() => {
    setReports([]);
    setStatus("loading");
    void load();
    return () => { request.current += 1; };
  }, [load]));

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  /** The card leaves the list only after the server has saved the change. */
  const move = useCallback(async (id: string) => {
    setBusyId(id);
    const error = await setReportResolved(id, !resolved);
    setBusyId(null);
    setMessage(error);
    if (!error) setReports((list) => list.filter((r) => r.id !== id));
  }, [resolved]);

  return { reports, status, message, refreshing, busyId, load, refresh, move };
}
