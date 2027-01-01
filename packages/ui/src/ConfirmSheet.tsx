import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "./Button";
import { useBarEnd } from "./Screen";
import { Sheet } from "./Sheet";
import { Text } from "./Text";
import { ThemeProvider, useTheme } from "./theme/ThemeProvider";

/** A sheet that slides up over the screen. Tapping outside closes it. */
export function BottomSheet({ open, onClose, closeLabel, children, footer, testID }: { open: boolean; onClose: () => void; /** What tapping outside means, for VoiceOver. */ closeLabel: string; children: ReactNode; /** Stays put while the rest scrolls. */ footer?: ReactNode; testID: string }) {
  const bottom = useBarEnd();
  const { height } = useWindowDimensions();
  const { scheme, roomy } = useTheme();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* A modal is drawn outside the screen, so it needs the theme again. */}
      <ThemeProvider scheme={scheme} roomy={roomy}>
      <View style={styles.fill}>
        <Pressable style={styles.shade} onPress={onClose} accessibilityRole="button" accessibilityLabel={closeLabel} testID={`${testID}-outside`} />
        <Sheet testID={`${testID}-sheet`} style={styles.sheet}>
          <ScrollView bounces={false} style={{ maxHeight: height * 0.8 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: footer ? 12 : bottom }}>{children}</ScrollView>
          {footer ? <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: bottom }}>{footer}</View> : null}
        </Sheet>
      </View>
      </ThemeProvider>
    </Modal>
  );
}

/** Asks before something that can't be taken back. Swiping away, tapping outside, and the second button all mean no. */
export function ConfirmSheet({
  open, title, body, confirmLabel, cancelLabel, destructive = false, busy = false, error, onConfirm, onCancel, testID = "confirm",
}: {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  busy?: boolean;
  /** Shown in the sheet, so they can try again right there. */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
}) {
  const close = () => { if (!busy) onCancel(); };
  return (
    <BottomSheet open={open} onClose={close} closeLabel={cancelLabel} testID={testID}>
      <Text variant="title2" accessibilityRole="header">{title}</Text>
      {body ? <Text variant="body" className="mt-2 text-ink-2">{body}</Text> : null}
      {error ? <Text variant="body" className="mt-3 text-danger" accessibilityRole="alert" testID={`${testID}-error`}>{error}</Text> : null}
      <Button title={confirmLabel} variant={destructive ? "destructive" : "primary"} className="mt-6" loading={busy} onPress={onConfirm} testID={`${testID}-yes`} />
      <Button title={cancelLabel} variant="secondary" className="mt-3" disabled={busy} onPress={close} testID={`${testID}-no`} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  shade: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(6, 12, 24, 0.55)" },
  sheet: { overflow: "hidden" },
});
