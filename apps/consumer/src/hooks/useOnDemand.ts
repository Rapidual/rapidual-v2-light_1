import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { fetchActiveJob, fetchJob, fetchJobDriver, fetchOnDemandRules, fetchOnDemandStatus, WAITING, type Job, type JobDriver, type OnDemandRules, type OnDemandStatus } from "@/data/onDemand";

export const JOB_POLL_MS = 4000;

/** Whether "Pick up now" is open at this address. Null until the first answer. A new address keeps the last one meanwhile, and the server checks again when they ask. */
export function useOnDemandStatus(addressId: string | null) {
  const [status, setStatus] = useState<OnDemandStatus | null>(null);
  const refresh = useCallback(async () => { if (addressId) setStatus(await fetchOnDemandStatus(addressId)); }, [addressId]);
  useEffect(() => {
    let live = true;
    if (addressId) void fetchOnDemandStatus(addressId).then((s) => { if (live) setStatus(s); });
    return () => { live = false; };
  }, [addressId]);
  return { status, refresh };
}

/** The real waits and limits. Null until they're read, and the words then leave the number out. */
export function useOnDemandRules(): OnDemandRules | null {
  const [rules, setRules] = useState<OnDemandRules | null>(null);
  useEffect(() => {
    let live = true;
    void fetchOnDemandRules().then((r) => { if (live) setRules(r); });
    return () => { live = false; };
  }, []);
  return rules;
}

const withDriver = (job: Job | null) => job !== null && ["accepted", "en_route", "arrived"].includes(job.state);

/**
 * The customer's "Pick up now" pickup, read every few seconds while the app is
 * open. It keeps following the same job after it ends, so the screen can say how.
 */
export function useActiveJob(poll = true) {
  const [job, setJob] = useState<Job | null | undefined>(undefined);
  const [driver, setDriver] = useState<JobDriver | null>(null);
  const [failed, setFailed] = useState(false);
  const following = useRef<string | null>(null);
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    const read = following.current ? await fetchJob(following.current) : await fetchActiveJob();
    const at = read && withDriver(read) ? await fetchJobDriver(read.id) : null;
    if (mine !== turn.current) return;
    setFailed(read === undefined);
    // A failed read keeps what's on screen.
    if (read === undefined) return;
    if (read) following.current = read.id;
    setJob(read);
    setDriver(at);
  }, []);
  const forget = useCallback(() => { turn.current += 1; following.current = null; setJob(null); setDriver(null); }, []);

  const over = job === null || (job !== undefined && !WAITING.includes(job.state));
  useEffect(() => { if (poll) void refresh(); return () => { turn.current += 1; }; }, [poll, refresh]);
  useEffect(() => {
    const app = AppState.addEventListener("change", (s) => { if (s === "active") void refresh(); });
    const timer = poll && !over ? setInterval(() => { if (AppState.currentState === "active") void refresh(); }, JOB_POLL_MS) : null;
    return () => {
      app.remove();
      if (timer) clearInterval(timer);
    };
  }, [over, poll, refresh]);
  return { job, driver, failed, refresh, forget };
}
