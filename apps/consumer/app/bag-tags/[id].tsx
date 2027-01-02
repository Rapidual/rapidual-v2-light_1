import { bagName } from "@/lib/bagName";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Screen, Text, Card, EmptyState, useLargeText } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL } from "@rapidual/utils";
import { useLocalSearchParams } from "expo-router";
import { useColors } from "@/theme/tokens";
import { BagQR } from "@/components/BagQR";
import { LoadState } from "@/components/LoadState";
import { useBagTags } from "@/hooks/useBagTags";
import { useGoBack } from "@/hooks/useGoBack";

export default function BagTags() {
  const colors = useColors();
  const large = useLargeText();
  const goBack = useGoBack("/(tabs)/activity");
  const { id } = useLocalSearchParams<{ id: string }>();
  const { status, tags, refresh } = useBagTags(typeof id === "string" ? id : "");

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-2">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Bag tags</Text>
      </View>
      {status !== "ready" ? <LoadState status={status} what="your bag tags" testID="bag-tags" onRetry={refresh} /> : null}
      {status === "ready" && tags.length === 0 ? (
        <EmptyState
          testID="bag-tags-empty"
          icon={<Ionicons name="qr-code-outline" size={32} color={colors.ink3} />}
          title="No tags yet"
          body="Tags show here once your pickup is booked."
          action={{ label: "Check again", onPress: refresh, testID: "bag-tags-refresh" }}
          secondary={{ label: "Back", onPress: goBack }}
        />
      ) : null}
      {tags.length > 0 ? (
        <Text variant="label" className="mb-4 leading-6">Show these at pickup. Your driver scans each bag, and WashHQ scans it again.</Text>
      ) : null}
      {tags.map((tag) => (
        <Card key={tag.id} className={`mb-3 ${large ? "" : "flex-row items-center"}`}>
          <View className="bg-navy-900 rounded-xl p-2" style={{ alignSelf: "flex-start" }}><BagQR value={tag.tagId} size={88} /></View>
          <View className={large ? "mt-3" : "flex-1 ml-4"}>
            <Text variant="heading">Bag {tag.seq}</Text>
            <Text variant="caption" className="mt-1">{tag.tagId}</Text>
            {tag.hamper ? <Text variant="caption" className="mt-0.5">{`In hamper ${bagName(tag)}`}</Text> : null}
            <View className="flex-row items-center mt-2">
              <View className="w-2 h-2 rounded-full bg-success mr-1.5" />
              <Text variant="caption" className="text-success">{BAG_CUSTODY_LABEL[tag.custody]}</Text>
            </View>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
