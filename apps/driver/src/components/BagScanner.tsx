import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Button, Input, Text } from "@rapidual/ui";

/**
 * QR scan for bag tags. The camera fires the same code repeatedly, so a short
 * lock lets the parent handle one scan. Typing the tag works on web and when
 * the camera permission is denied.
 */
export function BagScanner({
  onScan,
  onClose,
}: {
  onScan: (code: string) => void;
  onClose: () => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [manual, setManual] = useState("");
  const [locked, setLocked] = useState(false);
  const cameraOk = Platform.OS !== "web" && permission?.granted === true;

  useEffect(() => {
    if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  const submit = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed || locked) return;
    setLocked(true);
    onScan(trimmed);
    setTimeout(() => setLocked(false), 1200);
  };

  return (
    <View className="mb-3">
      {cameraOk ? (
        <View className="overflow-hidden rounded-2xl mb-3" style={{ height: 220 }}>
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={locked ? undefined : ({ data }) => submit(data)}
          />
        </View>
      ) : (
        <Text variant="caption" className="mb-2">
          {Platform.OS === "web"
            ? "This browser preview has no scanner. Type the tag printed on the bag."
            : "Camera permission is off. Type the tag, or allow the camera and reopen the scanner."}
        </Text>
      )}
      <Input
        testID="bag-tag-input"
        label="Bag tag"
        value={manual}
        onChangeText={setManual}
        placeholder="RPL-XXXXXXXX-B1"
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <Button title="Use this tag" testID="bag-tag-submit" variant="secondary" onPress={() => submit(manual)} className="mb-2" />
      <Button title="Close scanner" testID="scan-close" variant="ghost" onPress={onClose} />
    </View>
  );
}
