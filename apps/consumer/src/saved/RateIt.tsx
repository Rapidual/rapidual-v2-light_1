import { useEffect, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Text } from "@rapidual/ui";
import { Stars } from "@/components/Stars";
import { submitRating } from "@/data/repo";
import { success } from "@/lib/haptics";
import { fetchStoreStars, rateStoreOrder } from "./data";

/** One tap and it's sent. Then one quiet offer: a tip, or help. Nothing pops up. */
export function RateIt({ kind, id, className = "" }: { kind: "laundry" | "store"; id: string; className?: string }) {
  const router = useRouter();
  const [stars, setStars] = useState(0);
  const [state, setState] = useState<"ask" | "busy" | "thanks">("ask");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== "store") return;
    let current = true;
    void fetchStoreStars(id).then((n) => { if (current && n !== null) { setStars(n); setState("thanks"); } });
    return () => { current = false; };
  }, [kind, id]);
  const send = async (n: number) => {
    // A store order can be rated again. Laundry's page has the driver's stars and the tip, so changes go there.
    if (state === "busy" || (kind === "laundry" && state === "thanks")) return;
    const before = stars;
    setStars(n);
    setState("busy");
    setError(null);
    const problem = kind === "store" ? await rateStoreOrder(id, n) : (await submitRating(id, { driver: 0, timeliness: n, quality: n, tipCents: 0, comments: "" })) ? null : "Your rating didn't save. Try again.";
    if (problem) { setStars(before); setState("ask"); setError(problem); return; }
    setState("thanks");
    success();
    AccessibilityInfo.announceForAccessibility("Thanks. Your rating is in.");
  };
  const low = stars > 0 && stars <= 3;
  return (
    <View className={className} testID={`rate-${kind}`}>
      <Text variant="headline">{state === "thanks" ? (low ? "Thanks for telling us" : "Thanks. Glad it went well") : "How did it go?"}</Text>
      <Stars value={stars} onChange={(n) => void send(n)} testID={`rate-${kind}-star`} />
      {error ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert" testID="rate-error">{error}</Text> : null}
      {state !== "thanks" ? null : low ? <Button title="Tell us what went wrong" size="md" variant="secondary" className="mt-3" onPress={() => router.push(kind === "store" ? `/shop/report/${id}` : `/report/${id}`)} testID="rate-help" />
        : kind === "laundry" ? <Button title="Add a tip or a note" size="md" variant="secondary" className="mt-3" onPress={() => router.push(`/rate/${id}?stars=${stars}`)} testID="rate-more" /> : null}
    </View>
  );
}
