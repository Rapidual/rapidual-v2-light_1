import { useCallback, useRef, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { pacificDate, whenLabel, yearDayLabel } from "@rapidual/shared";
import { Badge, Button, Card, ConfirmSheet, EmptyState, Input, Text, useLargeText, useScrollEnd, useTheme, Skeleton } from "@rapidual/ui";
import { ActiveDrivers } from "@/admin/ActiveDrivers";
import { useConsole } from "@/admin/useConsole";
import { DriverPhotos } from "@/components/driver/DriverPhotos";
import { RenewalReview } from "@/components/driver/RenewalReview";
import {
  DOCUMENTS, fetchApplications, fetchChecksMode, fetchRenewals, refreshCheck, reviewApplication, showPhone, startCheck, VEHICLES,
  type ChecksMode, type Decision, type DriverApplication, type Renewal,
} from "@/lib/driverApplication";
import { approvalBlock, checkCopy } from "@/lib/driverCheck";
import { outcome } from "@/lib/haptics";

const STATUS: Record<DriverApplication["status"], string> = { draft: "Draft", submitted: "Waiting", needs_changes: "Sent back", approved: "Approved", declined: "Declined" };

const TABS = [{ id: "waiting", label: "To review" }, { id: "decided", label: "Decided" }, { id: "active", label: "Driving" }] as const;

interface Board { status: "loading" | "ready" | "error"; list: DriverApplication[]; renewals: Renewal[]; mode: ChecksMode | null }
const LOADING: Board = { status: "loading", list: [], renewals: [], mode: null };

/** Admin: people who applied to drive, and drivers with a new license or insurance. */
export default function Approvals() {
  const scrollEnd = useScrollEnd();
  const stacked = useLargeText();
  const { colors } = useTheme();
  const on = useConsole();
  const [tab, setTab] = useState<"active" | "waiting" | "decided">("waiting");
  const waiting = tab !== "decided";
  const [state, setState] = useState<Board>(LOADING);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    const [list, renewals, mode] = await Promise.all([fetchApplications(waiting), waiting ? fetchRenewals("waiting") : [], fetchChecksMode()]);
    if (mine === request.current) setState(list && renewals ? { status: "ready", list, renewals, mode } : { ...LOADING, status: "error" });
  }, [waiting]);
  useFocusEffect(useCallback(() => {
    setState(LOADING);
    void load();
    return () => { request.current += 1; };
  }, [load]));
  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="approvals-screen">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.primary} />}
      >
        <Text variant="title" accessibilityRole="header" className="pt-3 mb-4">Drivers</Text>
        <View className={`${stacked ? "" : "flex-row "}rounded-2xl bg-surface-2 p-1 mb-5`} accessibilityRole="tablist">
          {TABS.filter((t) => on || t.id !== "active").map((t) => (
            <Pressable key={t.id} onPress={() => setTab(t.id)} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }} testID={`approvals-${t.id}`} style={{ minHeight: 44 }} className={`${stacked ? "" : "flex-1 "}items-center justify-center rounded-xl ${tab === t.id ? "bg-primary" : ""}`}>
              <Text variant="subhead" style={{ color: tab === t.id ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
        {tab === "active" ? <ActiveDrivers /> : state.status === "loading" ? (
          <Skeleton label="Loading applications" testID="approvals-loading" />
        ) : state.status === "error" ? (
          <EmptyState testID="approvals-error" tone="problem" title="Applications didn't load" body="Check your connection and try again." action={{ label: "Try again", onPress: () => void refresh(), loading: refreshing }} />
        ) : state.list.length + state.renewals.length === 0 ? (
          <EmptyState testID="approvals-empty" icon={<Ionicons name="people-outline" size={36} color={colors.ink3} />} title={waiting ? "Nobody is waiting" : "Nothing decided yet"} body={waiting ? "New applications, licenses, and insurance show here." : undefined} action={{ label: "Check again", onPress: () => void refresh(), loading: refreshing }} />
        ) : (
          <>
            {state.mode === "test" ? <Text variant="footnote" className="mb-4" testID="checks-test">Background checks are in test mode. Results aren't real.</Text> : null}
            {state.renewals.map((r) => <RenewalReview key={`${r.userId}-${r.kind}-${r.sentAt}`} renewal={r} onDone={load} />)}
            {state.list.map((a) => <Application key={a.userId} application={a} mode={state.mode} onDone={load} />)}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Fact({ label, value, bad = false }: { label: string; value: string; bad?: boolean }) {
  return (
    <View className="mt-3" accessible accessibilityLabel={`${label}: ${value}`}>
      <Text variant="footnote">{label}</Text>
      <Text variant="body" className={bad ? "text-danger" : ""}>{value}</Text>
    </View>
  );
}

function Application({ application: a, mode, onDone }: { application: DriverApplication; mode: ChecksMode | null; onDone: () => Promise<void> }) {
  const { colors } = useTheme();
  const [asking, setAsking] = useState<Decision | null>(null);
  const [writing, setWriting] = useState<Exclude<Decision, "approved"> | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = pacificDate();
  const expired = (day: string | null) => day === null || day <= today;
  const blocked = approvalBlock(a, mode, today);

  const decide = async () => {
    if (!asking) return;
    setBusy(true);
    setError(null);
    const problem = outcome(await reviewApplication(a.userId, asking, note.trim()));
    setBusy(false);
    if (problem) {
      setError(problem);
      return;
    }
    setAsking(null);
    await onDone();
  };
  const name = a.legalName || "Applicant";

  return (
    <Card className="mb-4" testID={`application-${a.userId}`}>
      <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <Text variant="title2" style={{ flexShrink: 1 }}>{name}</Text>
        <Badge label={STATUS[a.status]} tone="navy" />
      </View>
      {a.submittedAt ? <Text variant="footnote" className="mt-1">Sent {whenLabel(a.submittedAt)}</Text> : null}
      <Pressable onPress={() => { Linking.openURL(`tel:${a.phone}`).catch(() => undefined); }} accessibilityRole="link" accessibilityLabel={`Call ${name}, ${showPhone(a.phone)}`} style={{ minHeight: 44 }} className="flex-row items-center mt-1">
        <Ionicons name="call" size={18} color={colors.primary} />
        <Text variant="body" className="ml-2 text-primary">{showPhone(a.phone)}</Text>
      </Pressable>
      <Fact label="Vehicle" value={[a.year, a.color, a.make, a.model].filter(Boolean).join(" ") + (a.vehicleType ? ` (${VEHICLES.find((v) => v.id === a.vehicleType)?.label})` : "")} />
      <Fact label="Plate" value={a.plate} />
      <Fact label="License expires" value={`${yearDayLabel(a.licenseExpires ?? "")}${expired(a.licenseExpires) ? " (expired)" : ""}`} bad={expired(a.licenseExpires)} />
      <Fact label="Insurance expires" value={`${yearDayLabel(a.insuranceExpires ?? "")}${expired(a.insuranceExpires) ? " (expired)" : ""}`} bad={expired(a.insuranceExpires)} />

      <Text variant="footnote" className="mt-4 mb-2">Photos</Text>
      <DriverPhotos photos={DOCUMENTS.map((d) => ({ title: d.adminTitle, path: a.documents[d.kind] ?? null }))} />
      <Check application={a} mode={mode} onChanged={onDone} />

      {a.status === "submitted" ? (
        <>
          {writing ? (
            <View className="mt-4">
              <Input label={writing === "declined" ? "Why? They'll see this." : "What should they fix? They'll see this."} value={note} onChangeText={setNote} multiline maxLength={500} testID="review-note" />
              <Button title={writing === "declined" ? "Decline" : "Send it back"} variant={writing === "declined" ? "destructive" : "primary"} disabled={!note.trim()} onPress={() => { setError(null); setAsking(writing); }} testID="review-note-next" />
              <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => { setWriting(null); setNote(""); }} />
            </View>
          ) : (
            <View className="mt-4">
              <Button title={blocked ?? "Approve"} disabled={blocked !== null} onPress={() => { setError(null); setAsking("approved"); }} testID="review-approve" />
              <Button title="Ask for a change" variant="secondary" className="mt-2" onPress={() => setWriting("needs_changes")} testID="review-change" />
              {a.backgroundCheck === "review" ? null : <Button title="Decline" variant="ghost" size="md" className="mt-1" onPress={() => setWriting("declined")} testID="review-decline" />}
            </View>
          )}
        </>
      ) : a.note ? <Fact label="What you told them" value={a.note} /> : null}

      <ConfirmSheet
        testID="review"
        open={asking !== null}
        title={asking === "approved" ? `Approve ${name}?` : asking === "declined" ? `Decline ${name}?` : `Send this back to ${name}?`}
        body={asking === "approved" ? "They can go online and see customers' names and addresses on their stops. We'll send them a notification." : `We'll send them this: "${note.trim()}"`}
        confirmLabel={asking === "approved" ? "Approve driver" : asking === "declined" ? "Decline" : "Send it back"}
        cancelLabel="Not yet"
        destructive={asking === "declined"}
        busy={busy}
        error={error}
        onConfirm={() => void decide()}
        onCancel={() => setAsking(null)}
      />
    </Card>
  );
}

/** Where the background check stands, and the one thing to do about it. */
function Check({ application: a, mode, onChanged }: { application: DriverApplication; mode: ChecksMode | null; onChanged: () => Promise<void> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = checkCopy(a.backgroundCheck, mode);
  const action = a.status === "submitted" ? copy.action : null;
  const expired = a.licenseExpires === null || a.insuranceExpires === null || a.licenseExpires <= pacificDate() || a.insuranceExpires <= pacificDate();
  const run = async () => {
    setBusy(true);
    setError(null);
    const answer = await (action === "start" ? startCheck : refreshCheck)(a.userId);
    setBusy(false);
    if (answer.ok) await onChanged();
    else setError(answer.message);
  };
  return (
    <View className="mt-4 rounded-2xl bg-surface-2 p-4" testID="background-check">
      <View className="flex-row" accessible accessibilityLabel={`Background check: ${copy.title}. ${copy.body}`}>
        <Ionicons name={copy.tone === "good" ? "shield-checkmark" : copy.tone === "stop" ? "alert-circle" : "shield-outline"} size={24} color={copy.tone === "good" ? colors.primary : copy.tone === "stop" ? colors.danger : colors.ink2} />
        <View className="flex-1 ml-3">
          <Text variant="footnote">{a.testCheck ? "Background check (test)" : "Background check"}</Text>
          <Text variant="headline">{copy.title}</Text>
          <Text variant="subhead" className="mt-0.5">{copy.body}</Text>
        </View>
      </View>
      {error ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="check-error">{error}</Text> : null}
      {action ? <Button title={action === "start" ? "Start the check" : "Check again"} variant={action === "start" ? "primary" : "secondary"} size="md" className="mt-4" loading={busy} disabled={action === "start" && expired} onPress={() => void run()} testID={`check-${action}`} /> : null}
    </View>
  );
}
