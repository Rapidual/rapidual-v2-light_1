import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button, Card, Screen, Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { useWallet, type SavedCard } from "@/store/wallet";
import { useGoBack } from "@/hooks/useGoBack";

const brandIcon: Record<string, keyof typeof Ionicons.glyphMap> = { Visa: "card", Mastercard: "card", Amex: "card" };

export default function PaymentMethods() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)/profile");
  const cards = useWallet((s) => s.cards);
  const status = useWallet((s) => s.status);
  const busy = useWallet((s) => s.busy);
  const pendingId = useWallet((s) => s.pendingId);
  const hydrate = useWallet((s) => s.hydrate);
  const addCard = useWallet((s) => s.addCard);
  const makeDefault = useWallet((s) => s.makeDefault);
  const remove = useWallet((s) => s.remove);
  const [note, setNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (status === "idle") void hydrate();
  }, [status, hydrate]);

  const loaded = status === "loaded";
  const loading = status === "idle" || status === "loading";

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title">Payment methods</Text>
      </View>

      {loading ? (
        <View testID="payment-methods-loading" accessibilityRole="progressbar" accessibilityLabel="Loading your cards">
          <ActivityIndicator color={colors.primary} />
          <Text variant="body" className="mt-3">Loading your cards</Text>
        </View>
      ) : null}

      {status === "error" ? (
        <View accessibilityRole="alert" testID="payment-methods-error">
          <Text variant="headline" className="text-danger">Couldn't load your cards</Text>
          <Text variant="footnote" className="mt-1">Check your connection and try again.</Text>
          <Button
            title="Retry"
            className="mt-4"
            testID="payment-methods-retry"
            accessibilityLabel="Retry"
            onPress={() => {
              setActionError(null);
              void hydrate();
            }}
          />
        </View>
      ) : null}

      {loaded && cards.length === 0 ? (
        <Text variant="body" className="mb-4" testID="payment-methods-empty">No saved cards yet.</Text>
      ) : null}

      {loaded ? cards.map((card) => (
        <SavedCardRow
          key={card.id}
          card={card}
          locked={pendingId !== null}
          busy={pendingId === card.id}
          onMakeDefault={(id) => {
            void (async () => {
              setActionError(null);
              const result = await makeDefault(id);
              if (useWallet.getState().status === "loaded" && result === "failed") {
                setActionError("Couldn't make that card the default. Try again.");
              }
            })();
          }}
          onRemove={(id) => {
            void (async () => {
              setActionError(null);
              const result = await remove(id);
              if (useWallet.getState().status === "loaded" && result === "failed") {
                setActionError("Couldn't remove that card. Try again.");
              }
            })();
          }}
        />
      )) : null}

      {loaded ? (
        <Button
          title={busy ? "Opening secure sheet…" : "Add payment method"}
          variant="secondary"
          className="mt-2"
          disabled={busy || pendingId !== null}
          onPress={async () => {
            setActionError(null);
            const res = await addCard();
            setNote(res.message);
          }}
        />
      ) : null}
      {loaded && note ? (
        <View className="rounded-xl bg-navy-700 border border-navy-600/60 p-3 mt-3 flex-row items-start">
          <Ionicons name="shield-checkmark" size={18} color={colors.success} />
          <Text variant="caption" className="ml-3 flex-1 leading-5">{note}</Text>
        </View>
      ) : null}
      {loaded && actionError ? (
        <Text variant="footnote" className="text-danger mt-3" accessibilityRole="alert">{actionError}</Text>
      ) : null}
      {loaded ? (
        <Text variant="caption" className="mt-3 text-center text-ink-faint">
          Cards are stored by Stripe — Rapidual never sees the numbers.
        </Text>
      ) : null}
    </Screen>
  );
}

function SavedCardRow({
  card,
  locked,
  busy,
  onMakeDefault,
  onRemove,
}: {
  card: SavedCard;
  locked: boolean;
  busy: boolean;
  onMakeDefault: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const colors = useColors();
  return (
    <Card className="mb-3 flex-row items-center">
      <View className="w-11 h-11 rounded-xl bg-navy-600 items-center justify-center"><Ionicons name={brandIcon[card.brand] ?? "card"} size={22} color={colors.ink} /></View>
      <View className="flex-1 ml-3">
        <Text variant="heading" className="text-base">{card.brand} •••• {card.last4}</Text>
        <Text variant="caption" className="mt-0.5">Exp {card.exp}</Text>
      </View>
      {card.isDefault ? (
        <View className="rounded-full bg-success/15 px-3 py-1"><Text className="text-success text-xs font-semibold">Default</Text></View>
      ) : (
        <Pressable
          onPress={() => onMakeDefault(card.id)}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel={`Make ${card.brand} card ending in ${card.last4} the default`}
          accessibilityState={{ disabled: locked, busy }}
          testID={`payment-default-${card.id}`}
          className={`mr-3 items-center justify-center ${locked ? "opacity-50" : ""}`}
          style={{ minHeight: 44 }}
        >
          <Text variant="caption" className="text-primary">Default</Text>
        </Pressable>
      )}
      {!card.isDefault ? (
        <Pressable
          onPress={() => onRemove(card.id)}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${card.brand} card ending in ${card.last4}`}
          accessibilityState={{ disabled: locked, busy }}
          testID={`payment-remove-${card.id}`}
          className={`items-center justify-center ${locked ? "opacity-50" : ""}`}
          style={{ width: 44, height: 44 }}
        >
          <Ionicons name="trash-outline" size={20} color={colors.ink3} />
        </Pressable>
      ) : null}
    </Card>
  );
}
