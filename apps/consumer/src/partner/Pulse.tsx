import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, Card, ListGroup, ListRow, Text, useLargeText } from "@rapidual/ui";
import { money } from "@/components/shop/ShopParts";
import { fetchDemand, fetchPulse, type Pulse } from "./plus";

const versus = (now: number, before: number, said: (n: number) => string): string => (before === 0 && now === 0 ? "None yet" : before === 0 ? "None last week" : `${said(before)} last week`);

/** This week, next to last week. Then the one thing to do about it. */
export function StoreWeek({ storeId }: { storeId: string }) {
  const router = useRouter();
  const large = useLargeText();
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [wanted, setWanted] = useState<{ term: string; people: number }[]>([]);
  useFocusEffect(useCallback(() => {
    let current = true;
    void fetchPulse(storeId).then((p) => { if (current && p !== undefined) setPulse(p); });
    void fetchDemand(storeId).then((d) => { if (current && d) setWanted(d); });
    return () => { current = false; };
  }, [storeId]));
  if (!pulse) return null;
  const facts = [
    { label: "Orders", value: pulse.orders.toLocaleString(), note: versus(pulse.orders, pulse.ordersBefore, (n) => n.toLocaleString()) },
    { label: "Sales", value: money(pulse.cents), note: versus(pulse.cents, pulse.centsBefore, money) },
    ...(pulse.answerMinutes === null ? [] : [{ label: "You answer in", value: pulse.answerMinutes < 1 ? "Under 1 min" : `${pulse.answerMinutes} min`, note: "Usually, in 2 weeks" }]),
    ...(pulse.hadPercent === null ? [] : [{ label: "Had it in stock", value: `${pulse.hadPercent}%`, note: "Of what was ordered" }]),
  ];
  return (
    <View testID="store-week">
      <Card className="mb-4">
        <Text variant="title2" accessibilityRole="header">This week</Text>
        <View className={large ? "" : "flex-row flex-wrap"}>
          {facts.map((f) => (
            <View key={f.label} style={{ width: large ? "100%" : "50%" }} className="mt-4" accessible accessibilityLabel={`${f.label}: ${f.value}. ${f.note}`}>
              <Text variant="footnote">{f.label}</Text>
              <Text variant="title2" className="mt-0.5">{f.value}</Text>
              <Text variant="caption" className="mt-0.5">{f.note}</Text>
            </View>
          ))}
        </View>
        {pulse.low > 0 ? <Button title={pulse.low === 1 ? "1 product is almost out" : `${pulse.low.toLocaleString()} products are almost out`} variant="secondary" size="md" className="mt-4" onPress={() => router.push("/stock-scan")} testID="week-low" /> : null}
      </Card>
      {wanted.length > 0 ? (
        <>
          <Text variant="title2" accessibilityRole="header" className="mt-2">Nobody has these yet</Text>
          <Text variant="footnote" className="mt-0.5 mb-3">Shoppers near you searched for them in the last 30 days</Text>
          <ListGroup className="mb-4">
            {wanted.map((w) => <ListRow key={w.term} title={w.term} value={`${w.people} people`} onPress={() => router.push({ pathname: "/product-edit", params: { name: w.term } })} label={`${w.term}, ${w.people} people looked. Add it`} testID={`wanted-${w.term}`} />)}
          </ListGroup>
        </>
      ) : null}
    </View>
  );
}
