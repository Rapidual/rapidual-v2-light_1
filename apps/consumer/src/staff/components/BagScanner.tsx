import { useEffect, useRef, useState } from "react";
import { Keyboard, Linking, Platform, View } from "react-native";
import { useCameraPermissions } from "expo-camera";
import { BAG_TAG_EXAMPLE, cleanBagTag } from "@rapidual/shared";
import { Button, Input, Text, useLargeText } from "@rapidual/ui";
import { ScanCamera } from "@/components/ScanCamera";

/** The camera reads the same code many times a second. */
const LOCK_MS = 1200;
/** A bag still in view after its scan is not a second scan. */
const SAME_CODE_MS = 5000;

/**
 * Reads bag tags. With the camera on, scanning is the whole job and typing is
 * one tap away for a torn tag. Without it, the field shows right away.
 */
export function BagScanner({ onScan }: { onScan: (code: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const large = useLargeText();
  const [manual, setManual] = useState("");
  const [typing, setTyping] = useState(false);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const [broken, setBroken] = useState(false);
  const cameraOk = Platform.OS !== "web" && permission?.granted === true && !broken;

  useEffect(() => {
    if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  const fromCamera = (data: string) => {
    const code = data.trim();
    const now = Date.now();
    const since = now - last.current.at;
    if (!code || since < LOCK_MS || (code === last.current.code && since < SAME_CODE_MS)) return;
    last.current = { code, at: now };
    onScan(code);
  };
  const submit = () => {
    const code = cleanBagTag(manual);
    if (!code) return;
    setManual("");
    // What to do next is under the keyboard.
    Keyboard.dismiss();
    onScan(code);
  };

  return (
    <View>
      {cameraOk ? (
        <ScanCamera label="Camera. Point it at the tag on the bag." types={["qr"]} onCode={fromCamera} onBroken={() => setBroken(true)} testID="bag-camera" />
      ) : null}
      {cameraOk && !typing ? (
        <Button title="Tag won't scan? Type it" testID="bag-tag-type" variant="ghost" onPress={() => setTyping(true)} />
      ) : (
        <View className={cameraOk ? "mt-3" : ""}>
          {cameraOk || Platform.OS === "web" ? null : (
            <View className="mb-2" testID="bag-camera-off">
              <Text variant="caption">{broken ? "The camera didn't start. Type the tag, or try the camera again." : "Camera access is off. Type the tag, or allow the camera in Settings."}</Text>
              <Button title={broken ? "Try the camera again" : "Open Settings"} size="md" variant="ghost" className="mt-1" onPress={() => { if (broken) setBroken(false); else Linking.openSettings().catch(() => undefined); }} testID="bag-camera-fix" />
            </View>
          )}
          {/* Side by side, because the keyboard covers whatever is under the field. */}
          <View className={large ? "" : "flex-row items-end"}>
            <Input
              testID="bag-tag-input"
              label="Bag tag"
              className={large ? "" : "flex-1 mr-2"}
              value={manual}
              onChangeText={setManual}
              onSubmitEditing={submit}
              returnKeyType="done"
              placeholder={BAG_TAG_EXAMPLE}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <Button title={large ? "Add bag" : "Add"} accessibilityLabel="Add bag" testID="bag-tag-submit" variant="secondary" className="mb-4" disabled={!manual.trim()} onPress={submit} />
          </View>
        </View>
      )}
    </View>
  );
}
