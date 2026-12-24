import { useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Text, Card, EmptyState } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { useNotifications } from "@/store/notifications";
import { LoadState } from "@/components/LoadState";
import { disablePushFromUser, enablePushFromUser, readPushStatus, type PushStatus } from "@/lib/push";
import { useGoBack } from "@/hooks/useGoBack";

export default function Notifications() {
  const colors = useColors();
  const goBack = useGoBack("/(tabs)");
  const { items, markAllRead, status: inbox, live, hydrate } = useNotifications();
  useEffect(() => { void hydrate(); }, [hydrate]);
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
    <Screen scroll>
      <View className="flex-row items-center justify-between pt-2 mb-4">
        <View className="flex-row items-center">
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="notifications-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
          <Text variant="title">Notifications</Text>
        </View>
        <Pressable onPress={markAllRead} accessibilityRole="button" accessibilityLabel="Mark all read" testID="notifications-mark-read"><Text variant="caption" className="text-primary">Mark all read</Text></Pressable>
      </View>

      <Card elevated className="flex-row items-center">
        <View className="w-10 h-10 rounded-full bg-primary/15 items-center justify-center"><Ionicons name="notifications" size={20} color={colors.orange} /></View>
        <View className="flex-1 ml-3">
          <Text variant="heading" className="text-base">Push notifications</Text>
          <Text variant="caption" className="mt-0.5">Pickup, delivery, and order updates</Text>
        </View>
        <Pressable
          onPress={() => void toggle()}
          disabled={status.kind !== "permission" || busy}
          accessibilityRole="switch"
          accessibilityLabel="Push notifications"
          accessibilityState={{ checked: registered, disabled: status.kind !== "permission" || busy }}
          testID="notifications-push-toggle"
        >
          <Ionicons name={registered ? "toggle" : "toggle-outline"} size={40} color={registered ? colors.orange : colors.inkFaint} />
        </Pressable>
      </Card>

      {status.kind === "loading" ? (
        <Text variant="caption" className="mt-3" testID="notifications-push-status">Checking notification permission…</Text>
      ) : null}
      {status.kind === "unavailable" ? (
        <Text variant="caption" className="mt-3" testID="notifications-push-unavailable">
          Push alerts are available on the installed iPhone and Android app.
        </Text>
      ) : null}
      {denied ? (
        <Text variant="caption" className="mt-3" testID="notifications-push-denied">
          Notifications are off for Rapidual. Enable them in Settings.
        </Text>
      ) : null}
      {status.kind === "permission" && status.error ? (
        <Text className="text-danger text-sm mt-3" accessibilityRole="alert" testID="notifications-push-error">
          {status.error}
        </Text>
      ) : null}
      {busy ? <Text variant="caption" className="mt-3" testID="notifications-push-busy">Saving this device…</Text> : null}

      <View className="mt-4">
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
