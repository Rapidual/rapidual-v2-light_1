import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import type { FlagView, LiveOrderRow, OpsSnapshot, TriageItem } from "@rapidual/ops-console";
import { configured, loadSnapshot, supabase, toggleFlag } from "./api.ts";

type View = "orders" | "triage" | "flags" | "health";

function money(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(at).replace(/[\u00a0\u202f]/g, " ");
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [view, setView] = useState<View>("orders");
  const [snapshot, setSnapshot] = useState<OpsSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ flag: FlagView; value: boolean | string } | null>(null);
  const [confirm, setConfirm] = useState("");
  const [flagError, setFlagError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const refresh = useCallback(async (current: Session) => {
    setBusy(true);
    setLoadError(null);
    try {
      setSnapshot(await loadSnapshot(current));
    } catch (error) {
      setSnapshot(null);
      setLoadError(error instanceof Error ? error.message : "The ops console could not load");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!session) {
      setSnapshot(null);
      return;
    }
    void refresh(session);
    const timer = window.setInterval(() => void refresh(session), 30_000);
    return () => window.clearInterval(timer);
  }, [session, refresh]);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    setAuthError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      const message = error.message.toLowerCase();
      setAuthError(message.includes("fetch") || message.includes("network")
        ? "Sign-in could not be reached. Try again."
        : "That email or password did not match an admin account.");
    }
  };

  const applyToggle = async () => {
    if (!session || !pending) return;
    setFlagError(null);
    try {
      const next = await toggleFlag(session, pending.flag, pending.value, confirm || null);
      setSnapshot(next);
      setPending(null);
      setConfirm("");
    } catch (error) {
      setFlagError(error instanceof Error ? error.message : "The switch did not change");
    }
  };

  if (!configured) {
    return (
      <main className="shell narrow">
        <Brand />
        <section className="card">
          <h1>Ops is not configured</h1>
          <p>Set the public Supabase URL and anon key for this private app. The service role key never belongs here.</p>
        </section>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="shell narrow">
        <Brand />
        <form className="card" onSubmit={(event) => void signIn(event)}>
          <h1>Founder sign in</h1>
          <p>Admin or founder accounts only. This console is separate from the public Rapidual site.</p>
          <label>
            Email
            <input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label>
            Password
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>
          {authError ? <p className="danger">{authError}</p> : null}
          <button className="primary" type="submit">Sign in</button>
        </form>
      </main>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <Brand />
        <nav>
          {([
            ["orders", "Live orders"],
            ["triage", "Triage"],
            ["flags", "Flags"],
            ["health", "Health"],
          ] as const).map(([id, label]) => (
            <button key={id} className={view === id ? "tab on" : "tab"} onClick={() => setView(id)} type="button">{label}</button>
          ))}
        </nav>
        <div className="top-actions">
          <button type="button" className="ghost" onClick={() => session && void refresh(session)} disabled={busy}>
            {busy ? "Refreshing" : "Refresh"}
          </button>
          <button type="button" className="ghost" onClick={() => void supabase?.auth.signOut()}>Sign out</button>
        </div>
      </header>

      {loadError ? <p className="banner danger">{loadError}</p> : null}

      <main className="shell">
        {!snapshot && !loadError ? <p className="muted">Loading live Orange County operations…</p> : null}
        {snapshot && view === "orders" ? <OrdersBoard snapshot={snapshot} /> : null}
        {snapshot && view === "triage" ? <TriageBoard items={snapshot.triage.items} /> : null}
        {snapshot && view === "flags" ? (
          <FlagsBoard
            snapshot={snapshot}
            onAsk={(flag, value) => {
              setFlagError(null);
              setConfirm("");
              if (flag.highImpact) setPending({ flag, value });
              else {
                void toggleFlag(session, flag, value, null).then(setSnapshot).catch((error: unknown) => {
                  setFlagError(error instanceof Error ? error.message : "The switch did not change");
                });
              }
            }}
            error={flagError}
          />
        ) : null}
        {snapshot && view === "health" ? <HealthBoard snapshot={snapshot} /> : null}
      </main>

      {pending ? (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div className="card">
            <h2 id="confirm-title">Confirm {pending.flag.label}</h2>
            <p>This switch changes live operations. Type <strong>{pending.flag.confirmPhrase}</strong> to continue.</p>
            <p className="muted">Current state: {String(pending.flag.current)}</p>
            <input value={confirm} onChange={(event) => setConfirm(event.target.value)} autoFocus />
            {flagError ? <p className="danger">{flagError}</p> : null}
            <div className="row">
              <button type="button" className="ghost" onClick={() => setPending(null)}>Cancel</button>
              <button type="button" className="primary" onClick={() => void applyToggle()}>Apply change</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="mark">R</span>
      <div>
        <strong>Rapidual Ops</strong>
        <small>Orange County · private</small>
      </div>
    </div>
  );
}

function OrdersBoard({ snapshot }: { snapshot: OpsSnapshot }) {
  const { dispatch } = snapshot;
  return (
    <>
      <section className="metrics">
        <Metric label="Live orders" value={String(dispatch.activeCount)} />
        <Metric label="SLA watch" value={String(dispatch.slaWatch)} />
        <Metric label="SLA breach" value={String(dispatch.slaBreach)} tone={dispatch.slaBreach ? "danger" : undefined} />
        <Metric label="Drivers online" value={String(dispatch.drivers.online)} />
        <Metric
          label="On-demand"
          value={dispatch.onDemand.open ? "Open" : "Closed"}
          hint={dispatch.onDemand.reason === "closed_date" ? dispatch.onDemand.closedFor ?? "Closed date" : `${dispatch.onDemand.opens}–${dispatch.onDemand.closes}`}
        />
      </section>

      <section className="card">
        <header className="card-head">
          <h2>WashHQ queue</h2>
          <span className="muted">{dispatch.washhq.stuckOverHours} bags sitting over 18 hours</span>
        </header>
        <div className="chips">
          <Chip label="At WashHQ" value={dispatch.washhq.atWashHq} />
          <Chip label="Counted" value={dispatch.washhq.counted} />
          <Chip label="Washing" value={dispatch.washhq.washing} />
          <Chip label="Ready" value={dispatch.washhq.ready} />
          <Chip label="Out for delivery" value={dispatch.washhq.outForDelivery} />
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>Live orders</h2>
          <span className="muted">{dispatch.onDemand.pilotZipCount} pilot ZIPs</span>
        </header>
        {dispatch.orders.length === 0 ? (
          <Empty title="No live orders" body="When a laundry, shop, retail, or on-demand order is active in Orange County, it shows here." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Kind</th>
                  <th>Status</th>
                  <th>Customer</th>
                  <th>ZIP</th>
                  <th>SLA</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {dispatch.orders.map((row) => <OrderRow key={`${row.kind}-${row.id}`} row={row} />)}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <header className="card-head">
          <h2>Drivers</h2>
          <span className="muted">{dispatch.drivers.staleGps} with stale GPS</span>
        </header>
        {dispatch.drivers.drivers.length === 0 ? (
          <Empty title="No drivers online" body="A driver appears here after they start a shift." />
        ) : (
          <ul className="list">
            {dispatch.drivers.drivers.map((driver) => (
              <li key={driver.id}>
                <strong>{driver.label}</strong>
                <span className={driver.stale ? "pill warn" : "pill ok"}>{driver.stale ? "Stale GPS" : "Live"}</span>
                <span className="muted">{when(driver.seenAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function OrderRow({ row }: { row: LiveOrderRow }) {
  return (
    <tr>
      <td className="mono">{row.id.slice(0, 8)}</td>
      <td>{row.kind.replace("_", " ")}</td>
      <td>{row.status.replaceAll("_", " ")}</td>
      <td>{row.customerLabel}</td>
      <td>{row.zip ?? "—"}{row.city ? ` · ${row.city}` : ""}</td>
      <td><span className={`pill ${row.slaRisk}`}>{row.slaReason ?? "On track"}</span></td>
      <td>{when(row.scheduledFor ?? row.createdAt)}</td>
    </tr>
  );
}

function TriageBoard({ items }: { items: TriageItem[] }) {
  const [openId, setOpenId] = useState<string | null>(items[0]?.id ?? null);
  const selected = useMemo(() => items.find((item) => item.id === openId) ?? items[0] ?? null, [items, openId]);
  if (items.length === 0) {
    return (
      <section className="card">
        <Empty title="Inbox is clear" body="Customer reports, 48-hour rewash or refund requests, $100 damage claims, and ops alerts land here." />
      </section>
    );
  }
  return (
    <div className="split">
      <section className="card">
        <h2>Triage inbox</h2>
        <ul className="list selectable">
          {items.map((item) => (
            <li key={item.id}>
              <button type="button" className={selected?.id === item.id ? "pick on" : "pick"} onClick={() => setOpenId(item.id)}>
                <strong>{item.issue}</strong>
                <span className="muted">{item.kind.replaceAll("_", " ")} · {item.customerLabel}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {selected ? (
        <section className="card">
          <h2>{selected.issue}</h2>
          <p className="muted">{selected.details ?? "No extra details"}</p>
          <dl className="facts">
            <div><dt>Kind</dt><dd>{selected.kind.replaceAll("_", " ")}</dd></div>
            <div><dt>Order</dt><dd className="mono">{selected.orderId?.slice(0, 8) ?? "—"}</dd></div>
            <div><dt>Asked</dt><dd>{money(selected.askedCents)}</dd></div>
            <div><dt>Cap left</dt><dd>{selected.capRemainingCents == null ? "—" : money(selected.capRemainingCents)}</dd></div>
            <div><dt>48-hour window</dt><dd>{selected.careWindowOpen == null ? "—" : selected.careWindowOpen ? `Open until ${when(selected.careWindowEndsAt)}` : "Closed"}</dd></div>
          </dl>
          <h3>Resolution checklist</h3>
          <ol className="checklist">
            {selected.checklist.map((step) => (
              <li key={step.id} className={step.done ? "done" : ""}>{step.label}</li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function FlagsBoard({
  snapshot,
  onAsk,
  error,
}: {
  snapshot: OpsSnapshot;
  onAsk: (flag: FlagView, value: boolean | string) => void;
  error: string | null;
}) {
  return (
    <section className="card">
      <header className="card-head">
        <h2>Feature flags</h2>
        <span className="muted">Stripe mode: {snapshot.flags.stripeMode}</span>
      </header>
      {error ? <p className="danger">{error}</p> : null}
      <ul className="flags">
        {snapshot.flags.flags.map((flag) => (
          <li key={flag.id}>
            <div>
              <strong>{flag.label}</strong>
              <p className="muted">{flag.note ?? (flag.highImpact ? "High-impact switch" : "Low-impact switch")}</p>
              <p>Current: <span className="mono">{String(flag.current)}</span></p>
            </div>
            {flag.writable && flag.kind === "boolean" ? (
              <button type="button" className={flag.current === true ? "primary" : "ghost"} onClick={() => onAsk(flag, flag.current !== true)}>
                {flag.current === true ? "Turn off" : "Turn on"}
              </button>
            ) : null}
            {flag.writable && flag.kind === "enum" ? (
              <select
                value={typeof flag.current === "string" ? flag.current : ""}
                onChange={(event) => onAsk(flag, event.target.value)}
              >
                {(flag.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : null}
            {!flag.writable ? <span className="pill">Read only</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function HealthBoard({ snapshot }: { snapshot: OpsSnapshot }) {
  return (
    <section className="card">
      <header className="card-head">
        <h2>System health</h2>
        <span className="muted">Migration {snapshot.health.migrationVersion ?? "unknown"}</span>
      </header>
      <ul className="list">
        {snapshot.health.checks.map((check) => (
          <li key={check.id}>
            <strong>{check.label}</strong>
            <span className={`pill ${check.tone}`}>{check.tone}</span>
            <span className="muted">{check.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Metric({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "danger" }) {
  return (
    <div className={`metric ${tone ?? ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

function Chip({ label, value }: { label: string; value: number }) {
  return <span className="chip">{label} <strong>{value}</strong></span>;
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}
