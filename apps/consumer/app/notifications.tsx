import { useEffect, useState } from "react";
import { Linking, View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { MutableEvent } from "@rapidual/shared";
import { Button, Screen, Text, Card, EmptyState, ListGroup, SwitchRow } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { useNotifications } from "@/store/notifications";
import { LoadState } from "@/components/LoadState";
import { disablePushFromUser, enablePushFromUser, readPushStatus, type PushStatus } from "@/lib/push";
import { useNotificationChoices } from "@/hooks/useNotificationChoices";
import { useGoBack } from "@/hooks/useGoBack";
import { useAddOn, useOfferPush } from "@/addon/data";
import { useDelight } from "@/lib/delight";
import { refreshUpdatesOn, useUpdatesOn } from "@/updates/data";

/** In the order they happen. `stage` and `step` ones show once the server sends them. */
export const CHOICES: readonly { label: string; events: readonly MutableEvent[]; stage?: true; step?: true }[] = [
  { label: "My order is in", events: ["order.confirmed"], step: true },
  { label: "My store order is bought", events: ["order.bought"], step: true },
  { label: "A driver is coming to me", events: ["laundry.driver_on_way", "job.accepted", "job.on_way"], stage: true },
  { label: "My bags are picked up", events: ["laundry.picked_up"] },
  { label: "My bags reach WashHQ", events: ["laundry.at_washhq"] },
  { label: "My laundry is clean", events: ["laundry.ready"], step: true },
  { label: "My laundry is on its way back", events: ["laundry.out_for_return"] },
  { label: "My laundry is delivered", events: ["laundry.delivered"] },
  { label: "A store order is coming, or here", events: ["shop.on_way", "shop.delivered"], stage: true },
];

export default function Notifications() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)");
  const { items, markAllRead, status: inbox, live, hydrate } = useNotifications();
  useEffect(() => { void hydrate(); }, [hydrate]);
  const { choices, error: choiceError, toggle: choose, reload } = useNotificationChoices();
  const stages = useDelight("stages"), steps = useUpdatesOn((s) => s.on);
  useEffect(() => { void refreshUpdatesOn(); }, []);
  const addOn = useAddOn(), offers = useOfferPush();
  const [status, setStatus] = useState<PushStatus>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readPushStatus().then((next) => {
      if (!cancelled) setStatus(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const registered = status.kind === "permission" && status.registered;
  const denied = status.kind === "permission" && status.permission === "denied";

  const toggle = async () => {
    if (status.kind !== "permission" || busy) return;
    setBusy(true);
    try {
      if (registered) {
        await disablePushFromUser();
        setStatus({ kind: "permission", permission: status.permission, registered: false, error: null });
        return;
      }
      const result = await enablePushFromUser();
      if (result.ok) {
        setStatus({ kind: "permission", permission: "granted", registered: true, error: null });
        return;
      }
      if (result.reason === "denied") {
        setStatus({ kind: "permission", permission: "denied", registered: false, error: null });
        return;
      }
      if (result.reason === "save_failed") {
        setStatus({
          kind: "permission",
          permission: status.permission,
          registered: false,
          error: "Couldn't register this device. Try again.",
        });
        return;
      }
      // No token, usually because APNs credentials are not in EAS yet.
      setStatus({ kind: "permission", permission: status.permission, registered: false, error: null });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll onRefresh={hydrate}>
      <View className="flex-row flex-wrap items-center justify-between pt-2 mb-4" style={{ columnGap: 12 }}>
        <View className="flex-row items-center" style={{ flexShrink: 1 }}>
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="notifications-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
          <Text variant="title">Notifications</Text>
        </View>
        <Pressable onPress={markAllRead} accessibilityRole="button" accessibilityLabel="Mark all read" testID="notifications-mark-read" hitSlop={14}><Text variant="caption" className="text-primary">Mark all read</Text></Pressable>
      </View>

      <Card>
        <SwitchRow
          testID="notifications-push-toggle"
          className="-my-3"
          on={registered}
          label="Push notifications"
          detail={status.kind === "loading" ? "Checking this phone" : "Pickup, delivery, and order updates"}
          busy={busy}
          disabled={status.kind !== "permission"}
          onPress={() => void toggle()}
        />
      </Card>

      {status.kind === "unavailable" ? (
        <Text variant="caption" className="mt-3" testID="notifications-push-unavailable">
          Push notifications work in the iPhone app.
        </Text>
      ) : null}
      {denied ? (
        <View className="mt-3" testID="notifications-push-denied">
          <Text variant="caption">Notifications are off for Rapidual on this phone.</Text>
          <Button title="Open Settings" variant="secondary" size="md" className="mt-3" testID="notifications-open-settings" onPress={() => { Linking.openSettings().catch(() => undefined); }} />
        </View>
      ) : null}
      {status.kind === "permission" && status.error ? (
        <Text className="text-danger text-sm mt-3" accessibilityRole="alert" testID="notifications-push-error">
          {status.error}
        </Text>
      ) : null}
      {busy ? <Text variant="caption" className="mt-3" testID="notifications-push-busy">Saving this device…</Text> : null}

      <Text variant="heading" accessibilityRole="header" className="mt-6">Tell me when</Text>
      {choices.status === "ready" ? (
        <ListGroup className="mt-3" testID="notification-choices">
          {CHOICES.filter((c) => (stages || !c.stage) && (steps || !c.step)).map((c) => (
            <SwitchRow key={c.label} testID={`choice-${c.events[0]}`} className="px-4" on={!c.events.every((e) => choices.muted.includes(e))} label={c.label} onPress={() => void choose(c.events)} />
          ))}
        </ListGroup>
      ) : (
        <LoadState status={choices.status} what="your choices" testID="notification-choices" onRetry={() => void reload()} />
      )}
      {choiceError ? <Text className="text-danger mt-3" accessibilityRole="alert" testID="notification-choices-error">{choiceError}</Text> : null}
      <Text variant="footnote" className="mt-3">{stages ? "Charges, a driver at your door, and anything that needs you always come through." : "Charges and anything that needs you always come through."}{steps ? " From 9 PM to 7 AM, anything that can wait does." : ""}</Text>

      {addOn.on ? (
        <>
          <ListGroup className="mt-4"><SwitchRow testID="choice-offers" className="px-4" on={addOn.push} label="Offers when a driver is coming" detail="Like adding something from a store to your laundry trip" onPress={() => void offers.set(!addOn.push)} /></ListGroup>
          {offers.problem ? <Text className="text-danger mt-3" accessibilityRole="alert">{offers.problem}</Text> : null}
        </>
      ) : null}

      <Text variant="heading" accessibilityRole="header" className="mt-6">Recent</Text>
      <View className="mt-3">
        {!live ? (
          <LoadState status={inbox === "error" ? "error" : "loading"} what="your notifications" testID="notifications" onRetry={() => void hydrate()} />
        ) : items.length === 0 ? (
          <EmptyState
            testID="notifications-empty"
            icon={<Ionicons name="notifications-outline" size={32} color={colors.ink3} />}
            title="No notifications yet"
            body="Updates about your pickups and orders show here."
            action={{ label: "Done", onPress: goBack }}
          />
        ) : (
          items.map((n) => (
            <Card key={n.id} className="mb-2.5 flex-row items-start">
              <View className="w-9 h-9 rounded-full bg-navy-600 items-center justify-center mt-0.5">
                <Ionicons name={n.icon as keyof typeof Ionicons.glyphMap} size={18} color={colors.orange} />
              </View>
              <View className="flex-1 ml-3">
                <View className="flex-row items-center">
                  <Text variant="heading" className="text-sm flex-1">{n.title}</Text>
                  {!n.read ? <View className="w-2 h-2 rounded-full bg-primary ml-2" /> : null}
                </View>
                <Text variant="caption" className="mt-0.5 leading-5">{n.body}</Text>
                <Text variant="caption" className="mt-1 text-ink-faint">{n.at}</Text>
              </View>
            </Card>
          ))
        )}
      </View>
    </Screen>
  );
}
