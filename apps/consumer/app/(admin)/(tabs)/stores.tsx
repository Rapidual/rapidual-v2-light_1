import { useCallback, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { whenLabel } from "@rapidual/shared";
import { Badge, Button, Card, EmptyState, Text, useLargeText, useScrollEnd, useTheme, Skeleton } from "@rapidual/ui";
import { fetchPartners, needsReview } from "@/partner/admin";
import { PartnerReviews } from "@/partner/PartnerReviews";
import { BigStoreSwitches } from "@/staff/components/BigStoreSwitches";
import { fetchStoreRequests, setStoreRequest, type LeadStatus, type StoreRequest } from "@/lib/storeRequests";
import { outcome } from "@/lib/haptics";

const STATUS: Record<LeadStatus, string> = { new: "New", contacted: "Contacted", signed: "Signed up", passed: "Not a fit" };
const NEXT: Record<LeadStatus, readonly { to: LeadStatus; label: string }[]> = {
  new: [{ to: "contacted", label: "I contacted them" }, { to: "passed", label: "Not a fit" }],
  contacted: [{ to: "signed", label: "They signed up" }, { to: "passed", label: "Not a fit" }],
  signed: [{ to: "contacted", label: "Move back" }],
  passed: [{ to: "new", label: "Move back" }],
};

type Tab = "selling" | "wanted" | "done";

/** Admin: local stores customers asked for, and the ones that sell with us. */
export default function Stores() {
  const scrollEnd = useScrollEnd();
  const stacked = useLargeText();
  const { colors } = useTheme();
  const [chosen, setTab] = useState<Tab | null>(null);
  const [waiting, setWaiting] = useState(false);
  // A store waiting on us opens first, which is also where the notification points.
  const tab = chosen ?? (waiting ? "selling" : "wanted");
  const done = tab === "done";
  useFocusEffect(useCallback(() => { void fetchPartners().then((all) => setWaiting(all?.some(needsReview) ?? false)); }, []));
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; list: StoreRequest[] }>({ status: "loading", list: [] });
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    const list = await fetchStoreRequests(done);
    if (mine === request.current) setState(list ? { status: "ready", list } : { status: "error", list: [] });
  }, [done]);
  useFocusEffect(useCallback(() => {
    setState({ status: "loading", list: [] });
    void load();
    return () => { request.current += 1; };
  }, [load]));
  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  const move = async (r: StoreRequest, to: LeadStatus) => {
    setBusy(r.key);
    setError(null);
    const problem = outcome(await setStoreRequest(r.key, to));
    if (problem) setError({ key: r.key, message: problem });
    else await load();
    setBusy(null);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]} testID="stores-screen">
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.primary} />}>
        <Text variant="title" accessibilityRole="header" className="pt-3 mb-4">Stores</Text>
        <View className={`${stacked ? "" : "flex-row "}rounded-2xl bg-surface-2 p-1 mb-5`} accessibilityRole="tablist">
          {([["wanted", "Wanted"], ["done", "Done"], ["selling", "Selling"]] as const).map(([key, label]) => (
            <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} testID={`stores-${key === "wanted" ? "open" : key}`} style={{ minHeight: 44 }} className={`${stacked ? "" : "flex-1 "}items-center justify-center rounded-xl ${tab === key ? "bg-primary" : ""}`}>
              <Text variant="subhead" style={{ color: tab === key ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {tab === "selling" ? <><PartnerReviews /><BigStoreSwitches /></> : state.status === "loading" ? (
          <Skeleton label="Loading stores" testID="stores-loading" />
        ) : state.status === "error" ? (
          <EmptyState testID="stores-error" tone="problem" title="Store requests didn't load" body="Check your connection and try again." action={{ label: "Try again", onPress: () => void refresh(), loading: refreshing }} />
        ) : state.list.length === 0 ? (
          <EmptyState testID="stores-none" icon={<Ionicons name="storefront-outline" size={36} color={colors.ink3} />} title={done ? "Nothing here yet" : "No requests yet"} body={done ? "Stores that sign up or aren't a fit show here." : "Customers suggest stores from the Shop tab."} action={{ label: "Check again", onPress: () => void refresh(), loading: refreshing }} />
        ) : state.list.map((r) => (
          <Card key={r.key} className="mb-4" testID={`store-${r.key}`}>
            <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 8 }}>
              <Text variant="title2" style={{ flexShrink: 1 }}>{r.name}</Text>
              <Badge label={STATUS[r.status]} tone="navy" />
            </View>
            <Text variant="headline" className="mt-1">{`${r.people} ${r.people === 1 ? "person" : "people"} asked`}</Text>
            <Text variant="footnote" className="mt-0.5">{[r.areas.join(", "), r.lastAsked ? `last ${whenLabel(r.lastAsked)}` : ""].filter(Boolean).join(" · ")}</Text>
            {r.notes.map((note) => <Text key={note} variant="body" className="mt-2">{`"${note}"`}</Text>)}
            {error?.key === r.key ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert">{error.message}</Text> : null}
            <View className="mt-4" style={{ gap: 8 }}>
              {NEXT[r.status].map((n, i) => <Button key={n.to} title={n.label} size="md" variant={i === 0 ? "primary" : "ghost"} disabled={busy !== null} loading={busy === r.key && i === 0} onPress={() => void move(r, n.to)} testID={`store-${n.to}`} />)}
            </View>
          </Card>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
