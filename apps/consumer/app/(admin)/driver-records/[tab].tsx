import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { dayLabel, momentLabel, yearDayLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, Screen, Text } from "@rapidual/ui";
import { centsTyped } from "@/admin/pay/data";
import { Call, Figure, Figures, Segments } from "@/admin/parts";
import { DriverPhotos } from "@/components/driver/DriverPhotos";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { parseDay, typeDay } from "@/lib/driverApplication";
import { outcome } from "@/lib/haptics";
import { Header } from "@/sameday/parts";
import {
  INCIDENT, LACK, ask, decideProof, hours, quarterName, readBenefits, readIncidentBoard, readPapersBoard, recordPapers, savePremium, updateIncident,
  type BenefitsBoard, type DriverPapers, type DriverQuarter, type OpsIncident, type PapersBoard,
} from "@/staff/data/benefits";
import { formatUsd } from "@/staff/lib/money";

const TABS = [{ id: "papers", label: "Documents" }, { id: "health", label: "Health" }, { id: "accidents", label: "Accidents" }] as const;
type Tab = (typeof TABS)[number]["id"];
interface Got { papers: PapersBoard; health: BenefitsBoard; accidents: { on: boolean; reports: OpsIncident[] } }

/** Ops: who can drive, who's owed a health stipend, and what happened out there. */
export default function DriverRecords() {
  const goBack = useGoBack("/(admin)/admin-account");
  const router = useRouter();
  const { tab: asked } = useLocalSearchParams<{ tab: string }>();
  const tab = TABS.find((t) => t.id === asked)?.id ?? "papers";
  const [got, setGot] = useState<Got | "old" | null | undefined>(undefined);
  const load = useCallback(async () => {
    const [papers, health, accidents] = await Promise.all([ask("papers_board", readPapersBoard), ask("benefits_board", readBenefits), ask("incident_board", readIncidentBoard)]);
    const found = papers === "old" || health === "old" || accidents === "old" ? "old" : papers && health && accidents ? { papers, health, accidents } : null;
    setGot((was) => found ?? (was && was !== "old" ? was : null));
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old") return (
    <Screen>
      <Header title="Driver records" onBack={goBack} />
      {got === "old" ? <EmptyState testID="records-old" title="The server doesn't have this yet" body="Apply migration 0128 first." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="driver records" testID="records" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  const counts: Record<Tab, number> = { papers: got.papers.drivers.filter((d) => d.lack).length, health: got.health.quarters.flatMap((q) => q.drivers).filter((d) => d.proof?.status === "submitted").length, accidents: got.accidents.reports.filter((r) => r.status === "new").length };
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Driver records" onBack={goBack} />
      <View testID="records-screen">
        <Segments label="What to see" options={TABS.map((t) => ({ id: t.id, label: counts[t.id] > 0 ? `${t.label}, ${counts[t.id]}` : t.label }))} value={tab} onChange={(t: Tab) => router.setParams({ tab: t })} />
        {tab === "papers" ? <PapersTab board={got.papers} onChange={load} /> : tab === "health" ? <HealthTab board={got.health} onChange={load} /> : <AccidentsTab board={got.accidents} onChange={load} />}
      </View>
    </Screen>
  );
}

/** Runs one change at a time, and keeps what went wrong. */
function useSave(onDone: () => Promise<void>) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const save = async (run: () => Promise<string | null>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const no = outcome(await run());
    setBusy(false);
    setProblem(no);
    if (!no) await onDone();
    return !no;
  };
  return { busy, save, note: problem ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="records-problem">{problem}</Text> : null };
}

const PAYS = { ready: "Payouts are set up", needs_info: "Stripe needs something from them", none: "Payouts aren't set up", off: null } as const;
function PapersTab({ board, onChange }: { board: PapersBoard; onChange: () => Promise<void> }) {
  const stopped = board.drivers.filter((d) => d.lack).length;
  const list = [...board.drivers].sort((a, b) => Number(Boolean(b.lack)) - Number(Boolean(a.lack)));
  return (
    <>
      <Card elevated className="mb-4" testID={board.on ? "gate-on" : "gate-off"}>
        <Text variant="headline">{board.on ? "Nobody gets a stop without good documents" : "Nothing is blocked yet"}</Text>
        <Text variant="body" className="mt-1">{board.on ? (stopped === 0 ? "Everyone here can drive today." : `${stopped === 1 ? "One driver" : `${stopped} drivers`} can't get new stops.`) : stopped === 0 ? "Everyone's documents are good, so turning it on stops nobody." : `Turning it on would stop ${stopped === 1 ? "one driver" : `${stopped} drivers`}. Check theirs first.`}</Text>
      </Card>
      {list.length === 0 ? <EmptyState testID="papers-none" title="No drivers yet" action={{ label: "Check again", onPress: () => void onChange() }} /> : list.map((d) => <PapersCard key={d.driverId} d={d} onChange={onChange} />)}
    </>
  );
}
function PapersCard({ d, onChange }: { d: DriverPapers; onChange: () => Promise<void> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [license, setLicense] = useState(""), [insurance, setInsurance] = useState(""), [saw, setSaw] = useState("");
  const { busy, save, note } = useSave(onChange);
  const a = parseDay(license), b = parseDay(insurance);
  return (
    <Card className="mb-4" testID={`papers-${d.driverId}`}>
      <Text variant="headline">{d.name}</Text>
      {d.lack ? <Text variant="body" className="text-danger mt-1" testID={`lack-${d.driverId}`}>{LACK[d.lack]}</Text> : null}
      <Text variant="body" className="mt-1">{`License: ${d.license ? yearDayLabel(d.license) : "not checked"}`}</Text>
      <Text variant="body">{`Insurance: ${d.insurance ? yearDayLabel(d.insurance) : "not checked"}`}</Text>
      {PAYS[d.payout] ? <Text variant="body">{PAYS[d.payout]}</Text> : null}
      {d.stops > 0 ? <Text variant="body" className="text-danger mt-2" testID={`papers-stops-${d.driverId}`}>{`They have ${d.stops} ${d.stops === 1 ? "stop" : "stops"} on days they can't drive. Give ${d.stops === 1 ? "it" : "them"} to someone else.`}</Text> : null}
      <Call who={d.name} phone={d.phone} />
      {d.waiting.length > 0 ? <Button title="Check what they sent" className="mt-3" size="md" onPress={() => router.navigate("/approvals")} /> : null}
      {open ? (
        <View className="mt-3">
          <Text variant="body" className="mb-3">Look at both cards, then type the dates they end.</Text>
          <Input label="License ends" value={license} onChangeText={(v) => setLicense(typeDay(v))} placeholder="MM/DD/YYYY" keyboardType="number-pad" testID="papers-license" />
          <Input label="Insurance ends" value={insurance} onChangeText={(v) => setInsurance(typeDay(v))} placeholder="MM/DD/YYYY" keyboardType="number-pad" testID="papers-insurance" />
          <Input label="How you saw them" value={saw} onChangeText={setSaw} placeholder="In person" maxLength={300} testID="papers-note" />
          {note}
          <Button title="Save the dates" className="mt-2" disabled={!a || !b} loading={busy} onPress={() => { if (a && b) void save(() => recordPapers(d.driverId, a, b, saw)).then((ok) => { if (ok) setOpen(false); }); }} testID="papers-save" />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setOpen(false)} />
        </View>
      ) : d.applied ? null : <Button title={d.license ? "Update the dates" : "I've seen their cards"} variant="secondary" size="md" className="mt-3" onPress={() => setOpen(true)} testID={`papers-open-${d.driverId}`} />}
    </Card>
  );
}

function HealthTab({ board, onChange }: { board: BenefitsBoard; onChange: () => Promise<void> }) {
  const [typed, setTyped] = useState(""), [source, setSource] = useState("");
  const { busy, save, note } = useSave(onChange);
  const cents = centsTyped(typed), year = board.needsYear;
  return (
    <>
      {!board.on ? <Text variant="body" className="mb-4" testID="health-off">The stipend is off. Nothing here is owed until it's turned on.</Text> : null}
      {year ? (
        <Card elevated className="mb-4" testID="premium-needed">
          <Text variant="headline">{`${year}'s premium is out`}</Text>
          <Text variant="body" className="mt-1 mb-3">Covered California publishes the average monthly bronze premium by September 1. The stipend comes from it.</Text>
          <Input label="Dollars a month" value={typed} onChangeText={setTyped} keyboardType="decimal-pad" maxLength={7} testID="premium-amount" />
          <Input label="Where you found it" value={source} onChangeText={setSource} maxLength={300} testID="premium-source" />
          {note}
          <Button title={`Save ${year}'s`} disabled={cents === null || source.trim().length < 5} loading={busy} onPress={() => { if (cents !== null) void save(() => savePremium(year, cents, source)); }} testID="premium-save" />
        </Card>
      ) : null}
      {board.quarters.map((q) => {
        const drove = q.drivers.filter((d) => d.minutes > 0 || d.proof), owed = drove.filter((d) => d.closed).reduce((n, d) => n + d.amountCents, 0);
        return (
          <View key={q.quarter} className="mb-4" testID={`quarter-${q.quarter}`}>
            <Text variant="heading" accessibilityRole="header" className="mb-3">{quarterName(q.quarter)}</Text>
            {drove.length === 0 ? <Text variant="body">Nobody has driven this quarter.</Text> : (
              <>
                {owed > 0 ? <Text variant="body" className="mb-3">{`${formatUsd(owed)} earned, if everyone sends proof.`}</Text> : null}
                {drove.map((d) => <HealthCard key={d.driverId} d={d} onChange={onChange} />)}
              </>
            )}
          </View>
        );
      })}
      <Text variant="footnote">{board.premiums.map((p) => `${p.year}: ${formatUsd(p.monthlyCents)} a month. ${p.source}.`).join(" ")}</Text>
    </>
  );
}
function HealthCard({ d, onChange }: { d: DriverQuarter; onChange: () => Promise<void> }) {
  const [writing, setWriting] = useState(false), [why, setWhy] = useState("");
  const { busy, save, note } = useSave(onChange);
  const tier = d.tier === 100 ? "25 or more a week: the full amount" : d.tier === 50 ? "15 to 25 a week: half" : "Under 15 a week: nothing";
  return (
    <Card className="mb-3" testID={`health-${d.driverId}-${d.quarter}`}>
      <Text variant="headline">{d.name}</Text>
      <Text variant="body" className="mt-1">{d.closed ? tier : `So far. ${tier}`}</Text>
      <View className="mt-3"><Figures>
        <Figure label="Engaged hours" value={hours(d.minutes).replace(" hours", "")} />
        <Figure label="Hours a week" value={String(d.weeklyHours)} />
        <Figure label={d.closed ? "Stipend" : "Stipend so far"} value={formatUsd(d.amountCents)} />
      </Figures></View>
      {d.paid ? <Text variant="body" className="mt-3" testID="health-paid">{`${formatUsd(d.paid.cents)} added to their pay ${dayLabel(d.paid.at.slice(0, 10))}.`}</Text>
        : d.closed && d.amountCents > 0 ? <Text variant="body" className="mt-3">{d.proof ? `Pay it by ${dayLabel(d.payBy)}.` : "Waiting for their proof."}</Text> : null}
      {d.photos.length > 0 && d.proof?.status !== "returned" ? <View className="mt-3"><DriverPhotos bucket="driver-health" photos={d.photos.map((path, i) => ({ title: `Coverage ${i + 1}`, path }))} /></View> : null}
      {note}
      {d.proof?.status === "returned" ? <Text variant="body" className="mt-3">{`Sent back: ${d.proof.note ?? ""}`}</Text> : null}
      {d.proof?.status === "approved" && !d.paid ? <Text variant="body" className="mt-3">Coverage approved.</Text> : null}
      {d.proof?.status !== "submitted" ? null : writing ? (
        <View className="mt-3">
          <Input label="What should they fix? They'll see this." value={why} onChangeText={setWhy} multiline maxLength={500} testID="health-why" />
          <Button title="Send it back" disabled={!why.trim()} loading={busy} onPress={() => void save(() => decideProof(d, false, why.trim()))} testID="health-return-yes" />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setWriting(false)} />
        </View>
      ) : (
        <View className="mt-3">
          <Text variant="body" className="mb-3">Look for their name, the plan's name, and dates in this quarter. It has to be their own plan. One from an employer, Medicare, or Medi-Cal doesn't count.</Text>
          <Button title={d.closed && d.amountCents > 0 ? `Approve, and add ${formatUsd(d.amountCents)}` : "Approve the coverage"} loading={busy} onPress={() => void save(() => decideProof(d, true, ""))} testID="health-approve" />
          <Button title="Ask for a new photo" variant="secondary" className="mt-2" disabled={busy} onPress={() => setWriting(true)} testID="health-return" />
        </View>
      )}
    </Card>
  );
}

function AccidentsTab({ board, onChange }: { board: Got["accidents"]; onChange: () => Promise<void> }) {
  return board.reports.length === 0 ? <EmptyState testID="accidents-none" title="No accident reports" body={board.on ? undefined : "Drivers can't send one until driver_incidents is on."} action={{ label: "Check again", onPress: () => void onChange() }} /> : <>{board.reports.map((r) => <AccidentCard key={r.id} r={r} onChange={onChange} />)}</>;
}
function AccidentCard({ r, onChange }: { r: OpsIncident; onChange: () => Promise<void> }) {
  const [doing, setDoing] = useState<"insurer" | "closed" | null>(null), [claim, setClaim] = useState(r.claim ?? ""), [words, setWords] = useState("");
  const { busy, save, note } = useSave(async () => { setDoing(null); setWords(""); await onChange(); });
  return (
    <Card className="mb-4" testID={`accident-${r.id}`}>
      <Text variant="headline">{`${r.title}. ${r.driver}`}</Text>
      <Text variant="footnote" className="mt-0.5">{`${momentLabel(r.at)}, ${r.place}`}</Text>
      <Text variant="body" className={`mt-2 ${r.hurt === "Nobody hurt" ? "" : "text-danger"}`}>{[r.hurt, r.care ? "a doctor is involved" : null, r.police ? "the police came" : null].filter(Boolean).join(", ")}</Text>
      <Text variant="body" className="mt-1">{`${r.doing} when it happened.`}</Text>
      <Text variant="body" className="mt-2">{r.details}</Text>
      {r.others ? <Text variant="body" className="mt-2">{`Others: ${r.others}`}</Text> : null}
      <Call who={r.driver} phone={r.phone} />
      {r.photos.length > 0 ? <View className="mt-3"><DriverPhotos bucket="driver-incidents" photos={r.photos.map((path, i) => ({ title: `Photo ${i + 1}`, path }))} /></View> : null}
      <View className="mt-3">{r.log.map((l, i) => <Text key={i} variant="footnote" className="mt-1">{[`${momentLabel(l.at)}: ${INCIDENT[l.status]}`, l.claim ? `claim ${l.claim}` : null, l.by, l.note].filter(Boolean).join(", ")}</Text>)}</View>
      {note}
      {doing ? (
        <View className="mt-3">
          {doing === "insurer" ? <Input label="Claim number" value={claim} onChangeText={setClaim} maxLength={80} testID="accident-claim" /> : null}
          <Input label={doing === "closed" ? "How it ended" : "A note for the record"} value={words} onChangeText={setWords} multiline maxLength={1000} testID="accident-note" />
          <Button title={doing === "closed" ? "Close the report" : "Save"} disabled={doing === "closed" && words.trim().length < 3} loading={busy} onPress={() => void save(() => updateIncident(r.id, doing, claim, words))} testID="accident-save" />
          <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => setDoing(null)} />
        </View>
      ) : r.status === "closed" ? null : (
        <View className="mt-3">
          <Button title={r.status === "new" ? "I told the insurer" : "Add to the record"} onPress={() => setDoing("insurer")} testID={`accident-insurer-${r.id}`} />
          <Button title="Close it" variant="ghost" size="md" className="mt-1" onPress={() => setDoing("closed")} testID={`accident-close-${r.id}`} />
        </View>
      )}
    </Card>
  );
}
