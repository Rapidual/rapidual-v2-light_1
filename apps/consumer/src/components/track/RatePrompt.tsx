import { useState } from "react";
import { useRouter } from "expo-router";
import { Card, Text } from "@rapidual/ui";
import { Stars } from "@/components/Stars";
import { useActivity } from "@/store/activity";

/** On a delivered order that hasn't been rated. One tap picks the stars, and the next screen has the tip and the rest. */
export function RatePrompt({ orderId }: { orderId: string }) {
  const router = useRouter();
  const item = useActivity((s) => s.items.find((a) => a.id === orderId));
  const [stars, setStars] = useState(0);
  if (!item || item.rated) return null;
  return (
    <Card className="mt-4" testID="track-rate">
      <Text variant="headline" accessibilityRole="header">How did we do?</Text>
      <Stars value={stars} testID="track-rate-star" onChange={(n) => { setStars(n); router.push({ pathname: "/rate/[id]", params: { id: orderId, stars: String(n) } }); }} />
    </Card>
  );
}
