import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Badge, Button, Card, EmptyState, Input, Text } from "@rapidual/ui";
import { call } from "@/lib/reach";
import { showPhone } from "@/lib/driverApplication";
import { LoadState } from "@/components/LoadState";
import { blockProduct, fetchPartners, fetchTakenDown, needsReview, reviewPartner, reviewStore, type PartnerReview, type TakenDown } from "./admin";
import type { MyStore } from "./data";
import { Problem } from "./parts";

const PARTNER: Record<PartnerReview["status"], string> = { applied: "Wants to sell", approved: "Approved", paused: "Paused", declined: "Declined" };
const STORE: Record<MyStore["status"], string> = { draft: "Not sent yet", submitted: "Ready to check", live: "Approved", paused: "Paused", returned: "Sent back" };

/** Admin: who wants to sell with us, and each store they send. */
export function PartnerReviews() {
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; list: PartnerReview[]; down: TakenDown[] | undefined }>({ status: "loading" });
  const load = useCallback(async () => {
    const [list, down] = await Promise.all([fetchPartners(), fetchTakenDown()]);
    setState((was) => (list ? { status: "ready", list, down: down ?? (was.status === "ready" ? was.down : undefined) } : was.status === "ready" ? was : { status: "error" }));
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status !== "ready") return <LoadState status={state.status} what="stores" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="partners" />;
  // Whoever is waiting on us comes first.
  const list = [...state.list].sort((a, b) => Number(needsReview(b)) - Number(needsReview(a)));
  if (list.length === 0) return <EmptyState testID="partners-none" title="No stores have applied" body="When one does, you'll get a notification." action={{ label: "Check again", onPress: () => void load() }} />;
  return (
    <View testID="partners-screen">
      {list.map((p) => <PartnerCard key={p.id} partner={p} onChange={load} />)}
      {state.down && state.down.length === 0 ? null : <Text variant="title2" accessibilityRole="header" className="mt-4 mb-3">Taken down</Text>}
      {state.down ? state.down.map((d) => (
        <Card key={d.id} className="mb-3" testID={`down-${d.id}`}>
          <Text variant="headline">{d.name}</Text>
          <Text variant="footnote" className="mt-0.5">{`${d.storeName}: ${d.reason}`}</Text>
          <Decide yes="Put it back" onYes={() => blockProduct(d.id, null)} onChange={load} testID="down" />
        </Card>
      )) : <LoadState status="error" what="what you took down" onRetry={() => void load()} testID="down" />}
    </View>
  );
}

function PartnerCard({ partner: p, onChange }: { partner: PartnerReview; onChange: () => Promise<void> }) {
  return (
    <Card className="mb-4" testID={`partner-${p.id}`}>
      <Badge label={PARTNER[p.status]} tone="navy" />
      <Text variant="title2" className="mt-2">{p.name}</Text>
      <Text variant="body" className="mt-1">{p.contact}</Text>
      <Text variant="footnote" className="mt-0.5">{`Applied ${whenLabel(p.since)} · You keep ${p.commissionBps / 100}%`}</Text>
      {p.status !== "applied" && p.note ? <Text variant="footnote" className="mt-0.5">{p.note}</Text> : null}
      <Button title={`Call ${showPhone(p.phone)}`} variant="ghost" size="md" className="mt-1" onPress={() => call(`+1${p.phone}`, showPhone(p.phone))} testID="partner-call" />
      {p.status === "applied" ? <Decide yes="Approve" no="Decline" onYes={() => reviewPartner(p.id, "approved", null)} onNo={(why) => reviewPartner(p.id, "declined", why)} onChange={onChange} testID="partner" />
        : p.status === "approved" ? <Decide no="Pause" onNo={(why) => reviewPartner(p.id, "paused", why)} onChange={onChange} testID="partner" />
          : <Decide yes="Approve" onYes={() => reviewPartner(p.id, "approved", null)} onChange={onChange} testID="partner" />}
      {p.stores.map((s) => <StoreReview key={s.id} store={s} approved={p.status === "approved"} onChange={onChange} />)}
      {p.stores.length === 0 ? <Text variant="body" className="mt-4 pt-4 border-t border-line">No store added yet.</Text> : null}
    </Card>
  );
}

function StoreReview({ store: s, approved, onChange }: { store: MyStore; approved: boolean; onChange: () => Promise<void> }) {
  const router = useRouter();
  return (
    <View className="mt-4 pt-4 border-t border-line" testID={`review-${s.id}`}>
      <Text variant="headline">{s.name}</Text>
      <Text variant="body" className="mt-0.5">{`${s.line1}, ${s.city} ${s.zip}`}</Text>
      <Text variant="footnote" className="mt-0.5">{STORE[s.status]}</Text>
      <Button title="See it as a shopper" variant="ghost" size="md" className="mt-1" onPress={() => router.push(`/shop/${s.id}`)} testID="review-look" />
      {!approved || s.status === "draft" ? null : s.status === "submitted" ? <Decide yes="Approve store" no="Send back" onYes={() => reviewStore(s.id, "live", null)} onNo={(why) => reviewStore(s.id, "returned", why)} onChange={onChange} testID="review" />
        : s.status === "live" ? <Decide no="Pause store" onNo={(why) => reviewStore(s.id, "paused", why)} onChange={onChange} testID="review" />
          : <Decide yes="Approve store" onYes={() => reviewStore(s.id, "live", null)} onChange={onChange} testID="review" />}
    </View>
  );
}

/** Yes is one tap. No asks why first, because the store reads the reason. */
function Decide({ yes, no, onYes, onNo, onChange, testID }: { yes?: string; no?: string; onYes?: () => Promise<string | null>; onNo?: (why: string) => Promise<string | null>; onChange: () => Promise<void>; testID: string }) {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (call: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const problem = await call();
    if (problem) setError(problem);
    else { setAsking(false); setWhy(""); setTried(false); await onChange(); }
    setBusy(false);
  };
  if (asking && no && onNo) {
    return (
      <View className="mt-3">
        <Input label="Why? They'll read this." value={why} onChangeText={setWhy} maxLength={500} multiline error={tried && !why.trim() ? "Tell them why" : undefined} testID={`${testID}-why`} />
        <Problem message={error} testID={`${testID}-error`} />
        <Button title={no} variant="destructive" loading={busy} onPress={() => { setTried(true); if (why.trim()) void run(() => onNo(why.trim())); }} testID={`${testID}-no-send`} />
        <Button title="Go back" variant="ghost" className="mt-2" disabled={busy} onPress={() => setAsking(false)} testID={`${testID}-no-back`} />
      </View>
    );
  }
  return (
    <View className="mt-3" style={{ gap: 8 }}>
      <Problem message={error} testID={`${testID}-error`} />
      {yes && onYes ? <Button title={yes} size="md" loading={busy} onPress={() => void run(onYes)} testID={`${testID}-yes`} /> : null}
      {no ? <Button title={no} size="md" variant="secondary" disabled={busy} onPress={() => setAsking(true)} testID={`${testID}-no`} /> : null}
    </View>
  );
}
