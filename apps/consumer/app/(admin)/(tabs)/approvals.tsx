import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Image, Linking, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { pacificDate, whenLabel, yearDayLabel } from "@rapidual/shared";
import { Badge, Button, Card, ConfirmSheet, EmptyState, Input, Text, useScrollEnd, useTheme } from "@rapidual/ui";
import { documentUrl, DOCUMENTS, fetchApplications, reviewApplication, showPhone, VEHICLES, type Decision, type DriverApplication } from "@/lib/driverApplication";

const STATUS: Record<DriverApplication["status"], string> = { draft: "Draft", submitted: "Waiting", needs_changes: "Sent back", approved: "Approved", declined: "Declined" };

/** Admin: people who applied to drive. */
export default function Approvals() {
  const scrollEnd = useScrollEnd();
  const { colors } = useTheme();
  const [waiting, setWaiting] = useState(true);
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; list: DriverApplication[] }>({ status: "loading", list: [] });
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    const list = await fetchApplications(waiting);
    if (mine === request.current) setState(list ? { status: "ready", list } : { status: "error", list: [] });
  }, [waiting]);
  useFocusEffect(useCallback(() => {
    setState({ status: "loading", list: [] });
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
        <Text variant="title" accessibilityRole="header" className="pt-3 mb-4">Driver applications</Text>
        <View className="flex-row rounded-2xl bg-surface-2 p-1 mb-5" accessibilityRole="tablist">
          {[true, false].map((value) => (
            <Pressable key={String(value)} onPress={() => setWaiting(value)} accessibilityRole="tab" accessibilityState={{ selected: waiting === value }} testID={value ? "approvals-waiting" : "approvals-decided"} style={{ minHeight: 44 }} className={`flex-1 items-center justify-center rounded-xl ${waiting === value ? "bg-primary" : ""}`}>
              <Text variant="subhead" style={{ color: waiting === value ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{value ? "To review" : "Decided"}</Text>
            </Pressable>
          ))}
        </View>
        {state.status === "loading" ? (
          <View className="items-center py-16" accessibilityLabel="Loading applications" testID="approvals-loading"><ActivityIndicator color={colors.primary} /></View>
        ) : state.status === "error" ? (
          <EmptyState testID="approvals-error" tone="problem" title="Applications didn't load" body="Check your connection and try again." action={{ label: "Try again", onPress: () => void refresh(), loading: refreshing }} />
        ) : state.list.length === 0 ? (
          <EmptyState testID="approvals-empty" icon={<Ionicons name="people-outline" size={36} color={colors.ink3} />} title={waiting ? "Nobody is waiting" : "Nothing decided yet"} body={waiting ? "New applications show here." : undefined} action={{ label: "Check again", onPress: () => void refresh(), loading: refreshing }} />
        ) : state.list.map((a) => <Application key={a.userId} application={a} onDone={load} />)}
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

function Application({ application: a, onDone }: { application: DriverApplication; onDone: () => Promise<void> }) {
  const { colors } = useTheme();
  const [checked, setChecked] = useState(a.backgroundCheck === "clear");
  const [asking, setAsking] = useState<Decision | null>(null);
  const [writing, setWriting] = useState<Exclude<Decision, "approved"> | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = pacificDate();
  const expired = (day: string | null) => day === null || day <= today;
  const blocked = expired(a.licenseExpires) || expired(a.insuranceExpires) || DOCUMENTS.some((d) => !a.documents[d.kind]);

  const decide = async () => {
    if (!asking) return;
    setBusy(true);
    setError(null);
    const problem = await reviewApplication(a.userId, asking, note.trim(), checked);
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

      <Text variant="footnote" className="mt-4 mb-1">Photos</Text>
      {DOCUMENTS.map((d) => <Photo key={d.kind} title={d.title} path={a.documents[d.kind] ?? null} />)}

      {a.status === "submitted" ? (
        <>
          <Pressable
            onPress={() => setChecked(!checked)}
            disabled={a.backgroundCheck === "clear"}
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: a.backgroundCheck === "clear" }}
            accessibilityLabel="The background check came back clear"
            testID="background-checked"
            style={{ minHeight: 56 }}
            className="flex-row items-center mt-4 rounded-2xl bg-surface-2 px-4 py-3"
          >
            <Ionicons name={checked ? "checkbox" : "square-outline"} size={24} color={checked ? colors.primary : colors.ink2} />
            <View className="flex-1 ml-3">
              <Text variant="headline">The background check came back clear</Text>
              <Text variant="footnote" className="mt-0.5">The app doesn't run one yet. Check this only after you've done one yourself.</Text>
            </View>
          </Pressable>
          {writing ? (
            <View className="mt-4">
              <Input label={writing === "declined" ? "Why? They'll see this." : "What should they fix? They'll see this."} value={note} onChangeText={setNote} multiline maxLength={500} testID="review-note" />
              <Button title={writing === "declined" ? "Decline" : "Send it back"} variant={writing === "declined" ? "destructive" : "primary"} disabled={!note.trim()} onPress={() => { setError(null); setAsking(writing); }} testID="review-note-next" />
              <Button title="Never mind" variant="ghost" size="md" className="mt-1" onPress={() => { setWriting(null); setNote(""); }} />
            </View>
          ) : (
            <View className="mt-4">
              <Button title={blocked ? "Something is missing or expired" : checked ? "Approve" : "Approve after the background check"} disabled={blocked || !checked} onPress={() => { setError(null); setAsking("approved"); }} testID="review-approve" />
              <Button title="Ask for a change" variant="secondary" className="mt-2" onPress={() => setWriting("needs_changes")} testID="review-change" />
              <Button title="Decline" variant="ghost" size="md" className="mt-1" onPress={() => setWriting("declined")} testID="review-decline" />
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

/** Opened one at a time. The link works for five minutes. */
function Photo({ title, path }: { title: string; path: string | null }) {
  const { colors } = useTheme();
  const [state, setState] = useState<"idle" | "loading" | "failed" | { url: string }>("idle");
  if (!path) return <Text variant="body" className="py-2 text-danger">{title}: missing</Text>;
  const toggle = async () => {
    if (typeof state === "object") {
      setState("idle");
      return;
    }
    setState("loading");
    const url = await documentUrl(path);
    setState(url ? { url } : "failed");
  };
  return (
    <View>
      <Pressable onPress={() => void toggle()} accessibilityRole="button" accessibilityLabel={`${typeof state === "object" ? "Hide" : "See"} ${title}`} style={{ minHeight: 44 }} className="flex-row items-center">
        <Ionicons name={typeof state === "object" ? "chevron-down" : "image-outline"} size={18} color={colors.primary} />
        <Text variant="body" className="ml-2 flex-1 text-primary">{state === "loading" ? "Loading…" : state === "failed" ? `${title} didn't load. Try again` : title}</Text>
      </Pressable>
      {typeof state === "object" ? <Image source={{ uri: state.url }} resizeMode="contain" accessibilityLabel={title} onError={() => setState("failed")} className="w-full rounded-xl bg-surface-2 mb-2" style={{ height: 260 }} /> : null}
    </View>
  );
}
