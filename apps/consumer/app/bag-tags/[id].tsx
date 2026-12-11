import { useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL } from "@rapidual/utils";
import { useRouter, useLocalSearchParams } from "expo-router";
import { colors } from "@/theme/tokens";
import { BagQR } from "@/components/BagQR";
import { displayBagTags, fetchBagTags, type BagTag } from "@/lib/bags";

export default function BagTags() {
  const router = useRouter();
  const { id, bags } = useLocalSearchParams<{ id: string; bags?: string }>();
  const order = String(id ?? "ord");
  const n = Math.max(1, Number(bags ?? 3));
  const [tags, setTags] = useState<BagTag[]>(() => displayBagTags(order, n));

  useEffect(() => {
    let cancelled = false;
    setTags(displayBagTags(order, n));
    void fetchBagTags(order).then((rows) => {
      if (!cancelled && rows && rows.length > 0) setTags(rows);
    });
    return () => { cancelled = true; };
  }, [order, n]);

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-2">
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Bag tags</Text>
      </View>
      <Text variant="label" className="mb-4 leading-6">
        Each bag carries a code your driver scans at pickup and delivery, and WashHQ scans at intake.
      </Text>

      {tags.map((tag) => (
        <Card key={tag.id} className="mb-3 flex-row items-center">
          <View className="bg-navy-900 rounded-xl p-2"><BagQR value={tag.tagId} size={88} /></View>
          <View className="flex-1 ml-4">
            <Text variant="heading">Bag {tag.seq}</Text>
            <Text variant="caption" className="mt-1">{tag.tagId}</Text>
            <View className="flex-row items-center mt-2">
              <View className="w-2 h-2 rounded-full bg-success mr-1.5" />
              <Text variant="caption" className="text-success">{BAG_CUSTODY_LABEL[tag.custody]}</Text>
            </View>
          </View>
        </Card>
      ))}

      <Card className="mt-2 flex-row items-start">
        <Ionicons name="qr-code" size={20} color={colors.orange} />
        <Text variant="caption" className="ml-3 flex-1 leading-5">Show these at pickup. Each scan updates the chain of custody on your tracking screen.</Text>
      </Card>
    </Screen>
  );
}
