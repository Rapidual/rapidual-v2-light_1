import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ListGroup, ListRow, Text, useTheme } from "@rapidual/ui";
import { tick } from "@/lib/haptics";
import { useRecent } from "./recent";

/** What they looked for before, while the search box is open and empty. */
export function RecentSearches({ onPick }: { onPick: (word: string) => void }) {
  const { colors } = useTheme();
  const words = useRecent((s) => s.words);
  const clear = useRecent((s) => s.clear);
  if (words.length === 0) return null;
  return (
    <View className="mt-4" testID="recent-searches">
      <View className="flex-row items-center justify-between">
        <Text variant="headline" accessibilityRole="header">Recent</Text>
        <Pressable onPress={() => { tick(); clear(); }} accessibilityRole="button" accessibilityLabel="Clear recent searches" testID="recent-clear" className="justify-center" style={{ minHeight: 44, minWidth: 44 }}><Text variant="label" style={{ color: colors.primary, textAlign: "right" }}>Clear</Text></Pressable>
      </View>
      <ListGroup>{words.map((w) => <ListRow key={w} icon={<Ionicons name="time-outline" size={20} color={colors.ink3} />} title={w} onPress={() => { tick(); onPick(w); }} testID={`recent-${w}`} />)}</ListGroup>
    </View>
  );
}
