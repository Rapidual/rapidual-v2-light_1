import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, EmptyState, Input, Screen, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { Choice } from "@/components/OrderRows";
import { SupportCall } from "@/components/SupportCall";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome, tick } from "@/lib/haptics";
import { pickCustodyPhoto, uploadReportPhoto } from "@/lib/photos";
import { fetchOrder, type Order } from "@/sameday/data";
import { Header, Photo } from "@/sameday/parts";
import { STORE_ISSUE, reportStoreOrder, type StoreIssue } from "@/saved/data";

/** Something wrong with a store order. Tap which items, say what, add a photo. A person reads it. */
export default function StoreReport() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const goBack = useGoBack(`/shop/order/${id}`);
  const [state, setState] = useState<{ status: "loading" | "error" | "missing" } | { status: "ready"; order: Order }>({ status: "loading" });
  const [issue, setIssue] = useState<StoreIssue | null>(null), [items, setItems] = useState<string[]>([]);
  const [details, setDetails] = useState(""), [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [sent, setSent] = useState(false);
  const load = useCallback(async () => { const found = await fetchOrder(id); setState(found === undefined ? { status: "error" } : found?.order.state === "confirmed" ? { status: "ready", order: found.order } : { status: "missing" }); }, [id]);
  useEffect(() => { void load(); }, [load]);
  if (state.status !== "ready") {
    return (
      <Screen>
        <Header title="Get help" onBack={goBack} />
        {state.status === "missing" ? <EmptyState testID="help-missing" title="There's nothing to report on this one" action={{ label: "See your orders", onPress: () => router.replace("/(tabs)/activity") }} />
          : <LoadState status={state.status} what="your order" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="help" />}
        <SupportCall />
      </Screen>
    );
  }
  if (sent) return <Screen><Header onBack={goBack} /><EmptyState testID="help-sent" title="We've got it" body="Someone on our team will look into it and get back to you." action={{ label: "Done", onPress: goBack, testID: "help-done" }} /><SupportCall lead="Can't wait?" /></Screen>;
  const send = async () => {
    if (!issue || busy) return;
    setBusy(true);
    setError(null);
    const path = photo ? await uploadReportPhoto(id, photo) : null;
    const problem = outcome(photo && !path ? "Your photo didn't upload, so nothing was sent. Try again, or take the photo off." : await reportStoreOrder(id, { issue, details, photo: path, items }));
    setBusy(false);
    setError(problem);
    if (!problem) setSent(true);
  };
  const bought = state.order.lines.filter((l) => l.bought !== 0);
  return (
    <Screen scroll footer={
      <View>
        {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="help-error">{error}</Text> : null}
        <Button title="Send" disabled={!issue} loading={busy} onPress={() => void send()} testID="help-send" />
      </View>
    }>
      <Header title="Get help" onBack={goBack} />
      <View testID="help-screen">
        <Text variant="title2" accessibilityRole="header">What went wrong?</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="What went wrong?">{STORE_ISSUE.map((s) => <Choice key={s.key} on={issue === s.key} title={s.title} onPress={() => setIssue(s.key)} testID={`help-${s.key}`} />)}</View>
        {issue && issue !== "late" ? (
          <>
            <Text variant="title2" accessibilityRole="header" className="mt-6 mb-1">With what?</Text>
            {bought.map((l) => {
              const on = items.includes(l.id);
              return (
                <Pressable key={l.id} onPress={() => { tick(); setItems(on ? items.filter((i) => i !== l.id) : [...items, l.id]); }} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={l.name} testID={`help-item-${l.id}`} className="flex-row items-center py-2 active:opacity-80" style={{ minHeight: 64, gap: 12 }}>
                  <Photo url={l.image} size={48} radius={10} />
                  <Text variant="body" style={{ flex: 1 }}>{l.name}</Text>
                  <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={26} color={on ? colors.primary : colors.ink3} />
                </Pressable>
              );
            })}
          </>
        ) : null}
        <Input className="mt-5" label="Tell us more (optional)" value={details} onChangeText={setDetails} maxLength={1000} multiline testID="help-details" />
        <Button title={photo ? "Photo added. Take another" : "Add a photo"} variant="secondary" onPress={() => void pickCustodyPhoto().then((uri) => { if (uri) setPhoto(uri); })} testID="help-photo" />
        {photo ? <Button title="Take the photo off" variant="ghost" className="mt-1" onPress={() => setPhoto(null)} testID="help-photo-off" /> : null}
        <SupportCall />
      </View>
    </Screen>
  );
}
