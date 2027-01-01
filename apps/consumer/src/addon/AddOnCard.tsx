import { View, type ViewStyle } from "react-native";
import { useRouter } from "expo-router";
import { Button, Card, Text } from "@rapidual/ui";
import { useAddOn } from "@/addon/data";
import { short } from "@/sameday/parts";
import { dayWord } from "@/sameday/words";

/** One store order can ride along with their laundry. Nothing when there's no trip, or something's on it already. */
export function AddOnCard({ style }: { style?: ViewStyle }) {
  const router = useRouter();
  const { offer } = useAddOn();
  if (!offer) return null;
  return (
    <View style={style}>
      <Card elevated testID="add-on">
        <Text variant="headline">{offer.pickup ? `Your driver comes ${dayWord(offer.date)}` : `Your laundry is back ${dayWord(offer.date)}`}</Text>
        <Text variant="body" className="mt-1">{`Add something from a store. Delivery is ${short(offer.feeCents)} on the same trip.`}</Text>
        <Button title="See the stores" variant="secondary" size="md" className="mt-4" onPress={() => router.navigate("/(tabs)/marketplace")} testID="add-on-shop" />
      </Card>
    </View>
  );
}
