import { useCallback, useRef, useState } from "react";
import { Linking, View } from "react-native";
import * as Crypto from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, ListGroup, ListRow, Screen, Text } from "@rapidual/ui";
import { Call } from "@/admin/parts";
import { CheckRow } from "@/components/CheckRow";
import { Choice } from "@/components/OrderRows";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";
import { PhotoRows } from "@/staff/components/PhotoRows";
import { HAPPENED, HURT, INCIDENT, fetchIncidents, sendIncident, type Happened, type Hurt, type MyIncidents } from "@/staff/data/benefits";

const AGO = [{ key: "0", label: "Just now" }, { key: "60", label: "An hour ago" }, { key: "240", label: "Earlier today" }, { key: "1440", label: "Yesterday" }] as const;
/** A driver tells us about an accident. Safety first, then only what an insurer asks for. */
export default function Incident() {
  const goBack = useGoBack("/(drive)/drive-account");
  const [got, setGot] = useState<MyIncidents | "old" | null | undefined>(undefined);
  const [sent, setSent] = useState(false);
  const load = useCallback(async () => { const found = await fetchIncidents(); setGot((was) => found ?? (was && was !== "old" ? was : null)); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!got || got === "old" || !got.on) return (
    <Screen>
      <Header title="Report an accident" onBack={goBack} />
      {got === "old" || (got && !got.on) ? <EmptyState testID="incident-off" title="This isn't open yet" body="If someone is hurt, call 911. Then call us." action={{ label: "Done", onPress: goBack }} /> : <LoadState status={got === null ? "error" : "loading"} what="this" testID="incident" onRetry={() => { setGot(undefined); void load(); }} />}
    </Screen>
  );
  return (
    <Screen key={sent ? "sent" : "form"} scroll onRefresh={load}>
      <Header title="Report an accident" onBack={goBack} />
      <View testID="incident-screen">
        {sent ? (
          <Card elevated className="mb-4" testID="incident-sent">
            <Text variant="title2">We have it</Text>
            <Text variant="body" className="mt-1">Our team was just told, and we'll call you.</Text>
            {got.insurer && got.insurerPhone ? <View className="mt-3"><Text variant="body">{`If you were hurt, call ${got.insurer} too. They handle accident claims.`}</Text><Call who={got.insurer} phone={got.insurerPhone} /></View> : null}
            <Button title="Done" className="mt-4" onPress={goBack} testID="incident-done" />
          </Card>
        ) : <Form onSent={async () => { setSent(true); await load(); }} />}
        {got.reports.length > 0 ? (
          <View className="mt-6">
            <Text variant="heading" accessibilityRole="header" className="mb-3">Your reports</Text>
            <ListGroup>{got.reports.map((r) => <ListRow key={r.id} title={r.title} detail={`${momentLabel(r.at)}. ${INCIDENT[r.status]}${r.claim ? `, claim ${r.claim}` : ""}`} testID={`incident-${r.id}`} />)}</ListGroup>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

function Form({ onSent }: { onSent: () => Promise<void> }) {
  const [kind, setKind] = useState<Happened | null>(null), [hurt, setHurt] = useState<Hurt | null>(null), [ago, setAgo] = useState("0"), [care, setCare] = useState(false), [police, setPolice] = useState(false);
  const [place, setPlace] = useState(""), [details, setDetails] = useState(""), [others, setOthers] = useState(""), [uris, setUris] = useState<string[]>([]), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  // One report, however many times it takes to send.
  const request = useRef(Crypto.randomUUID()), ready = kind !== null && hurt !== null && place.trim().length >= 3 && details.trim().length >= 10;
  const send = async () => {
    if (!kind || !hurt || busy) return;
    setBusy(true);
    const no = outcome(await sendIncident({ happenedAt: new Date(Date.now() - Number(ago) * 60_000).toISOString(), kind, hurt, care, police, place, details, others }, uris, request.current));
    setBusy(false);
    setProblem(no);
    if (!no) await onSent();
  };
  return (
    <View>
      <Card elevated className="mb-6">
        <Text variant="title2">Is someone hurt?</Text>
        <Text variant="body" className="mt-1">Call 911 first. This can wait.</Text>
        <Button title="Call 911" variant="destructive" className="mt-4" onPress={() => { Linking.openURL("tel:911").catch(() => undefined); }} testID="incident-911" />
      </Card>
      <Text variant="title2" accessibilityRole="header">What happened</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="What happened" className="mb-6">{HAPPENED.map((h) => <Choice key={h.id} on={kind === h.id} title={h.title} onPress={() => setKind(h.id)} testID={`happened-${h.id}`} />)}</View>
      <Text variant="title2" accessibilityRole="header">Is anyone hurt</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Is anyone hurt" className="mb-4">{HURT.map((h) => <Choice key={h.id} on={hurt === h.id} title={h.title} onPress={() => setHurt(h.id)} testID={`hurt-${h.id}`} />)}</View>
      {hurt && hurt !== "nobody" ? <CheckRow on={care} title="They need a doctor, or have seen one" onPress={() => setCare(!care)} testID="incident-care" /> : null}
      <CheckRow on={police} title="The police came" onPress={() => setPolice(!police)} testID="incident-police" />
      <Text variant="label" className="mt-4 mb-2">When</Text>
      <Pills label="When" testID="incident-when" options={AGO} selected={ago} onSelect={setAgo} className="mb-4" />
      <Input label="Where" value={place} onChangeText={setPlace} placeholder="Jamboree at Main, Irvine" maxLength={300} testID="incident-place" />
      <Input label="What happened, in your words" value={details} onChangeText={setDetails} multiline maxLength={4000} testID="incident-details" />
      <Input label="Anyone else there" value={others} onChangeText={setOthers} multiline maxLength={1000} placeholder="Names, phones, plates, insurance" testID="incident-others" />
      <PhotoRows uris={uris} max={6} add="Add a photo" onChange={setUris} disabled={busy} />
      {problem ? <Text variant="body" className="text-danger mt-4" accessibilityRole="alert" testID="incident-problem">{problem}</Text> : null}
      <Button title="Send the report" className="mt-5" disabled={!ready} loading={busy} onPress={() => void send()} testID="incident-send" />
      <Text variant="footnote" className="mt-3">Once it's sent, it can't be changed. You can always send another.</Text>
    </View>
  );
}
