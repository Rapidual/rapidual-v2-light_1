import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { BAG_TAG_EXAMPLE, cleanBagTag } from "@rapidual/shared";
import { Button, Input, Text } from "@rapidual/ui";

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
  const [manual, setManual] = useState("");
  const [typing, setTyping] = useState(false);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const cameraOk = Platform.OS !== "web" && permission?.granted === true;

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
    onScan(code);
  };

  return (
    <View>
      {cameraOk ? (
        <View className="overflow-hidden rounded-2xl" style={{ height: 240 }} accessible accessibilityLabel="Camera. Point it at the tag on the bag.">
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => fromCamera(data)}
          />
        </View>
      ) : null}
      {cameraOk && !typing ? (
        <Button title="Tag won't scan? Type it" testID="bag-tag-type" variant="ghost" onPress={() => setTyping(true)} />
      ) : (
        <View className={cameraOk ? "mt-3" : ""}>
          {cameraOk || Platform.OS === "web" ? null : (
            <Text variant="caption" className="mb-2">Camera access is off. Type the tag, or allow the camera in Settings.</Text>
          )}
          <Input
            testID="bag-tag-input"
            label="Bag tag"
            value={manual}
            onChangeText={setManual}
            onSubmitEditing={submit}
            placeholder={BAG_TAG_EXAMPLE}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          <Button title="Add bag" testID="bag-tag-submit" variant="secondary" disabled={!manual.trim()} onPress={submit} />
        </View>
      )}
    </View>
  );
}
