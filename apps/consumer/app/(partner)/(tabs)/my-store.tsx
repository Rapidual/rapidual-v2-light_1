import { useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { pacificDate, storeStatus, timeLabel, weekdayName } from "@rapidual/shared";
import { Button, Card, ListGroup, ListRow, SwitchRow, Text, useTheme } from "@rapidual/ui";
import { CATEGORY } from "@/partner/kinds";
import { BestSellers } from "@/partner/BestSellers";
import { StoreWeek } from "@/partner/Pulse";
import { StoreRatings } from "@/partner/StoreRatings";
import { closedToday, setClosed, submitStore, type MyPartner, type MyStore } from "@/partner/data";
import { Problem, WithStore } from "@/partner/parts";
import { usePartner } from "@/partner/store";

/** Where the store stands with us, in one sentence, and what to do next. */
function standing(store: MyStore, partner: MyPartner): { title: string; body: string; send: boolean } {
  if (partner.status === "paused") return { title: "Your account is paused", body: partner.note ?? "Call us and we'll sort it out.", send: false };
  if (partner.status === "declined") return { title: "We can't take your store right now", body: partner.note ?? "Call us with any questions.", send: false };
  if (store.status === "returned") return { title: "Your store needs a change", body: store.note ?? "Call us with any questions.", send: true };
  if (store.status === "paused") return { title: "Your store is paused", body: store.note ?? "Call us and we'll sort it out.", send: false };
  if (store.status === "submitted") return { title: "We're looking at your store", body: "We'll send a notification when it's approved.", send: false };
  if (store.status === "draft") return { title: "Your store isn't sent yet", body: "Add your products, publish them, then send it to us to check.", send: true };
  if (partner.status === "applied") return { title: "We're looking at your account", body: "We'll send a notification when it's approved.", send: false };
  return { title: "Your store is approved", body: "Shoppers can find it when the shop is open.", send: false };
}

export default function MyStorePage() {
  return <WithStore title="Store">{(store, partner) => <Page key={store.id} store={store} partner={partner} />}</WithStore>;
}

function Page({ store, partner }: { store: MyStore; partner: MyPartner }) {
  const router = useRouter();
  const { colors } = useTheme();
  const load = usePartner((s) => s.load);
  const [busy, setBusy] = useState<"send" | "closed" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { title, body, send } = standing(store, partner);
  const off = closedToday(store);
  const run = async (what: "send" | "closed", call: () => Promise<string | null>) => {
    setBusy(what);
    setError(null);
    setError(await call());
    await load();
    setBusy(null);
  };
  const chevron = <Ionicons name="chevron-forward" size={18} color={colors.ink3} />;
  return (
    <View testID="my-store-screen">
      <Card className="mb-4" testID="store-standing">
        <Text variant="title2">{title}</Text>
        <Text variant="body" className="mt-1">{body}</Text>
        {send ? <Button title={store.status === "returned" ? "Send it again" : "Send my store"} className="mt-4" loading={busy === "send"} onPress={() => void run("send", () => submitStore(store.id))} testID="store-send" /> : null}
      </Card>
      <Problem message={error} testID="my-store-error" />
      <Card className="mb-4">
        <Text variant="headline">{storeStatus(store.hours, store.closedDays).label}</Text>
        <SwitchRow on={off} label="Closed today" detail="Nobody can order from you until tomorrow." busy={busy === "closed"} onPress={() => void run("closed", () => setClosed(store.id, pacificDate(new Date()), !off))} testID="store-closed-today" />
      </Card>
      <StoreWeek storeId={store.id} />
      <StoreRatings storeId={store.id} />
      <BestSellers storeId={store.id} />
      <ListGroup className="mb-4">
        <ListRow title={store.name} detail={`${CATEGORY[store.category] ?? "Store"} · ${store.line1}, ${store.city}`} trailing={chevron} onPress={() => router.push(`/store-edit?id=${store.id}`)} testID="store-edit-row" />
        {[1, 2, 3, 4, 5, 6, 0].map((d) => {
          const at = store.hours.find((h) => h.weekday === d);
          return <ListRow key={d} title={weekdayName(d)} value={at ? `${timeLabel(at.opens)} to ${timeLabel(at.closes)}` : "Closed"} />;
        })}
      </ListGroup>
      <Button title="Change details or hours" variant="secondary" onPress={() => router.push(`/store-edit?id=${store.id}`)} testID="store-change" />
      <Button title="Add another store" variant="ghost" className="mt-2" onPress={() => router.push("/store-edit")} testID="store-add" />
    </View>
  );
}
