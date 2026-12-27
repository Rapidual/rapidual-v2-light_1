import { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "expo-router";
import { WAITING, type Job, type JobDriver, type OnDemandTerms } from "@/data/onDemand";
import { rememberNow, useLastHome } from "@/lib/lastHome";
import { useActiveJob, useOnDemandStatus } from "@/hooks/useOnDemand";

/** An answer that takes longer than this isn't worth holding an empty space for. */
const HOLD_MS = 4_000;

/** What the top of Home can offer right now: the pickup on its way, or the terms for a new one. Nothing while it's off. */
export function useHomeNow(on: boolean, addressId: string | null): { job: Job | null; driver: JobDriver | null; terms: OnDemandTerms | null; hold: number | null } {
  const { status, refresh } = useOnDemandStatus(on ? addressId : null);
  const { job, driver, refresh: refreshJob } = useActiveJob(on);
  useFocusEffect(useCallback(() => { if (on) { void refresh(); void refreshJob(); } }, [on, refresh, refreshJob]));
  const height = useLastHome((s) => s.nowHeight);
  const [late, setLate] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setLate(true), HOLD_MS); return () => clearTimeout(timer); }, []);
  const off = status !== null && !status.open;
  useEffect(() => { if (off) rememberNow(null); }, [off]);
  if (!on) return { job: null, driver: null, terms: null, hold: null };
  const active = job && WAITING.includes(job.state) ? job : null;
  return { job: active, driver: active ? driver : null, terms: !active && status?.open ? status.terms : null, hold: !active && status === null && !late ? height : null };
}
