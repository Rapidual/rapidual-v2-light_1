import { useCallback } from "react";
import { useFocusEffect } from "expo-router";
import { WAITING, type Job, type JobDriver, type OnDemandTerms } from "@/data/onDemand";
import { useActiveJob, useOnDemandStatus } from "@/hooks/useOnDemand";

/** What the top of Home can offer right now: the pickup on its way, or the terms for a new one. Nothing while it's off. */
export function useHomeNow(on: boolean, addressId: string | null): { job: Job | null; driver: JobDriver | null; terms: OnDemandTerms | null } {
  const { status, refresh } = useOnDemandStatus(on ? addressId : null);
  const { job, driver, refresh: refreshJob } = useActiveJob(on);
  useFocusEffect(useCallback(() => { if (on) { void refresh(); void refreshJob(); } }, [on, refresh, refreshJob]));
  if (!on) return { job: null, driver: null, terms: null };
  const active = job && WAITING.includes(job.state) ? job : null;
  return { job: active, driver: active ? driver : null, terms: !active && status?.open ? status.terms : null };
}
