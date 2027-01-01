import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  HAPPY_PATH,
  STAGE_LABEL,
  careFlagLabels,
  formatUsdFromCents,
  slaLabel,
  type BagStage,
} from "@rapidual/washhq-ops";
import {
  assignBin,
  configured,
  holdBag,
  loadQueue,
  loadStatus,
  printTag,
  recordCost,
  resumeBag,
  rewashBag,
  scanBag,
  signIn,
  signOut,
  supabase,
} from "./api.ts";
import { readScannerSubmit } from "./scan.ts";
import type { StationBag, StationBin } from "./types.ts";

const BOARD: BagStage[] = [...HAPPY_PATH.filter((stage) => stage !== "driver_handoff"), "hold_damage_check", "rewash_required"];

export function App() {
  const [sessionReady, setSessionReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [bags, setBags] = useState<StationBag[]>([]);
  const [bins, setBins] = useState<StationBin[]>([]);
  const [costCents, setCostCents] = useState(0);
  const [scan, setScan] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [binCode, setBinCode] = useState("A1-01");
  const [costDraft, setCostDraft] = useState("");
  const [costNote, setCostNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);

  const selectedBag = bags.find((bag) => bag.tagId === selected) ?? null;

  const refresh = useCallback(async () => {
    const status = await loadStatus();
    setEnabled(status.enabled);
    if (!status.enabled) {
      setBags([]);
      setBins([]);
      setCostCents(0);
      return;
    }
    const queue = await loadQueue();
    setBags(queue.bags);
    setBins(queue.bins);
    setCostCents(queue.costCents);
    if (queue.bins[0] && !queue.bins.some((bin) => bin.code === binCode)) setBinCode(queue.bins[0].code);
  }, [binCode]);

  useEffect(() => {
    if (!supabase) {
      setSessionReady(true);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSignedIn(Boolean(data.session));
      setSessionReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setSignedIn(Boolean(session)));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    refresh().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load the plant queue"));
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [signedIn, refresh]);

  useEffect(() => {
    scanRef.current?.focus();
  }, [signedIn, enabled, selected]);

  const columns = useMemo(() => {
    const map = new Map<BagStage, StationBag[]>();
    for (const stage of BOARD) map.set(stage, []);
    for (const bag of bags) {
      const list = map.get(bag.stage) ?? [];
      list.push(bag);
      map.set(bag.stage, list);
    }
    return map;
  }, [bags]);

  const alerts = bags.filter((bag) => bag.sla === "overdue" || bag.sla === "warning");

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That action failed");
    } finally {
      setBusy(false);
      scanRef.current?.focus();
    }
  }

  async function onLogin(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      const raw = err instanceof Error ? err.message : "";
      setError(/failed to fetch|network|load failed/i.test(raw)
        ? "Could not reach WashHQ. Check the connection and try again."
        : raw || "Could not sign in");
    }
  }

  async function onScan(event: FormEvent) {
    event.preventDefault();
    const parsed = readScannerSubmit(scan);
    setScan("");
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    await run(async () => {
      const result = await scanBag(parsed.tagId, binCode);
      setSelected(result.bag.tagId);
      setMessage(`${result.bag.tagId} · ${STAGE_LABEL[result.bag.stage]}`);
    });
  }

  async function onPrint() {
    if (!selectedBag) return;
    await run(async () => {
      const printed = await printTag(selectedBag.tagId);
      const popup = window.open("", "washhq-tag", "width=480,height=720");
      if (!popup) throw new Error("Allow pop-ups to print the bag tag");
      popup.document.write(printed.html);
      popup.document.close();
      popup.focus();
      popup.print();
    });
  }

  if (!sessionReady) return <div className="empty">Opening WashHQ station…</div>;

  if (!configured) {
    return (
      <div className="login">
        <h1>WashHQ station</h1>
        <p className="muted">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then reload. The station shows live plant bags only.</p>
      </div>
    );
  }

  if (!signedIn) {
    return (
      <form className="login" onSubmit={onLogin}>
        <h1>WashHQ station</h1>
        <p className="muted">Sign in with a WashHQ or admin account. Irvine placeholder hub, 92614, until the plant address is set.</p>
        <label>
          Email
          <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" inputMode="email" />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        <p className="error">{error ?? ""}</p>
        <button className="btn primary" type="submit">Sign in</button>
      </form>
    );
  }

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <strong>WashHQ station</strong>
          <span>Orange County plant · scan every bag from intake to driver handoff</span>
        </div>
        <div className="stats">
          <div className="stat"><b>{bags.length}</b><span>Live bags</span></div>
          <div className="stat"><b>{alerts.length}</b><span>SLA alerts</span></div>
          <div className="stat"><b className="cost">{formatUsdFromCents(costCents)}</b><span>Wash cost</span></div>
        </div>
        <button className="btn" type="button" onClick={() => signOut()}>Sign out</button>
      </header>

      {enabled === false ? (
        <div className="banner">WashHQ station is off. An admin turns on app_settings.washhq_station when the plant is ready.</div>
      ) : (
        <div className="main">
          <aside className="rail">
            <form className="scan" onSubmit={onScan}>
              <label htmlFor="scan">Scan or type a bag tag</label>
              <input
                id="scan"
                ref={scanRef}
                value={scan}
                onChange={(e) => setScan(e.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="RPL-7KQ4WMXR-B1"
              />
              <button className="btn primary" type="submit" disabled={busy}>Record scan</button>
            </form>

            {selectedBag ? (
              <div className="scan">
                <strong>{selectedBag.tagId}</strong>
                <span className="meta">Order {selectedBag.orderShortCode} · {selectedBag.customerInitials} · bag {selectedBag.seq} of {selectedBag.bagCount}</span>
                <span className={`badge ${selectedBag.sla}`}>{slaLabel(selectedBag.sla)}</span>
                <div className="flags">
                  {careFlagLabels(selectedBag.careFlags).map((flag) => <span className="flag" key={flag}>{flag}</span>)}
                </div>
                <p className="cost">Wash cost {formatUsdFromCents(selectedBag.washCostCents)}</p>
                {selectedBag.binCode ? <p className="meta">Bin {selectedBag.binCode}</p> : null}
                <label>
                  Staging bin
                  <select value={binCode} onChange={(e) => setBinCode(e.target.value)}>
                    {bins.map((bin) => (
                      <option key={bin.code} value={bin.code}>{bin.code} · {bin.occupied}/{bin.capacity}</option>
                    ))}
                  </select>
                </label>
                <div className="actions">
                  <button className="btn" type="button" disabled={busy} onClick={() => run(async () => { await assignBin(selectedBag.tagId, binCode); })}>Assign bin</button>
                  <button className="btn" type="button" disabled={busy} onClick={onPrint}>Print tag</button>
                  <button className="btn danger" type="button" disabled={busy} onClick={() => run(async () => { await holdBag(selectedBag.tagId); })}>Damage hold</button>
                  <button className="btn danger" type="button" disabled={busy} onClick={() => run(async () => { await rewashBag(selectedBag.tagId); })}>Rewash</button>
                  {selectedBag.stage === "hold_damage_check" ? (
                    <button className="btn" type="button" disabled={busy} onClick={() => run(async () => { await resumeBag(selectedBag.tagId); })}>Resume</button>
                  ) : null}
                </div>
                <label>
                  Measured wash cost, cents
                  <input value={costDraft} onChange={(e) => setCostDraft(e.target.value)} inputMode="numeric" />
                </label>
                <label>
                  Why the cost changed
                  <input value={costNote} onChange={(e) => setCostNote(e.target.value)} />
                </label>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() => run(async () => {
                    await recordCost(selectedBag.tagId, Number(costDraft), costNote);
                    setCostDraft("");
                    setCostNote("");
                  })}
                >
                  Save wash cost
                </button>
              </div>
            ) : (
              <p className="muted">Scan a bag to see its stage, SLA, bin, and wash cost.</p>
            )}
            {message ? <p className="muted">{message}</p> : null}
            {error ? <p className="error">{error}</p> : null}
          </aside>

          <section className="board">
            {bags.length === 0 ? (
              <div className="empty">
                <h2>No bags on the plant floor</h2>
                <p className="muted">When a driver drops laundry at WashHQ, those bags appear here. Nothing is filled in until a real bag arrives.</p>
              </div>
            ) : (
              <div className="columns">
                {BOARD.map((stage) => (
                  <div className="col" key={stage}>
                    <h2>{STAGE_LABEL[stage]} · {(columns.get(stage) ?? []).length}</h2>
                    <div className="list">
                      {(columns.get(stage) ?? []).map((bag) => (
                        <button
                          type="button"
                          key={bag.bagId}
                          className={`card${selected === bag.tagId ? " selected" : ""}`}
                          onClick={() => setSelected(bag.tagId)}
                        >
                          <span className="tag">{bag.tagId}</span>
                          <span className="meta">{bag.orderShortCode} · {bag.customerInitials} · {bag.seq}/{bag.bagCount}</span>
                          <span className={`badge ${bag.sla}`}>{slaLabel(bag.sla)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
