import { useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { actionLabel } from "@rapidual/driver-offline";
import { Button, Sheet, Text, ThemeProvider } from "@rapidual/ui";
import { engine, queue } from "../offline/runtime";
import { useSyncStatus } from "../offline/useSyncStatus";
import { useSession } from "../store/session";

export function QueueSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const status = useSyncStatus();
  const userId = useSession((s) => s.session?.user.id ?? "");
  const [, setTick] = useState(0);
  const pending = userId ? queue.pending(userId) : [];
  const conflicts = userId ? queue.conflicts(userId) : [];

  return (
    <Modal visible={open} animationType="slide" transparent onRequestClose={onClose}>
      <ThemeProvider scheme="dark" roomy>
        <Pressable className="flex-1 justify-end bg-black/50" onPress={onClose}>
          <Pressable onPress={() => undefined}>
            <Sheet className="max-h-[80%] px-5 pb-8 pt-2">
              <Text variant="title2">Queued work</Text>
              <Text variant="footnote" className="mt-1 text-ink-2">
                {status.connectivity === "offline"
                  ? "No signal. These stay on this phone until Rapidual can take them."
                  : status.syncing
                    ? "Sending in the order you did them."
                    : "Everything here is saved on this phone."}
              </Text>
              <ScrollView className="mt-4" style={{ maxHeight: 360 }}>
                {conflicts.map((item) => (
                  <View key={item.id} className="mb-3 rounded-2xl bg-surface2 p-3" testID={`conflict-${item.id}`}>
                    <Text variant="headline">{item.kind === "reassigned" ? "Stop reassigned" : item.kind === "canceled" ? "Order canceled" : "Needs another look"}</Text>
                    <Text variant="body" className="mt-1">
                      {item.message}
                    </Text>
                    <Button
                      title="Dismiss"
                      variant="ghost"
                      size="md"
                      className="mt-2"
                      onPress={() => {
                        void queue.dismissConflict(item.id).then(() => setTick((n) => n + 1));
                      }}
                    />
                  </View>
                ))}
                {pending.length === 0 && conflicts.length === 0 ? (
                  <Text variant="body" className="text-ink-2">
                    Nothing waiting.
                  </Text>
                ) : (
                  pending.map((item) => (
                    <View key={item.id} className="mb-2 flex-row items-center justify-between rounded-2xl bg-surface2 px-3 py-3">
                      <Text variant="body">{actionLabel(item.action)}</Text>
                      <Text variant="caption" className="text-ink-3">
                        {item.status === "in_flight" ? "Sending" : "Saved"}
                      </Text>
                    </View>
                  ))
                )}
              </ScrollView>
              <Button
                title="Send now"
                testID="queue-retry"
                className="mt-4"
                loading={status.syncing}
                onPress={() => void engine.forceRetry()}
              />
              <Button title="Close" variant="ghost" className="mt-1" onPress={onClose} />
            </Sheet>
          </Pressable>
        </Pressable>
      </ThemeProvider>
    </Modal>
  );
}
