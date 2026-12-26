import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { BAG_TAG_EXAMPLE, cleanBagTag } from "@rapidual/shared";
import { Button, Input, Text } from "@rapidual/ui";

export function BagScanner({ onScan, continuous = false }: { onScan: (code: string) => void; continuous?: boolean }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [manual, setManual] = useState("");
  const [typing, setTyping] = useState(!continuous);
  const last = useRef(0);
  const cameraOk = Platform.OS !== "web" && permission?.granted === true;

  useEffect(() => {
    if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  const fromCamera = (data: string) => {
    const now = Date.now();
    if (!continuous && now - last.current < 800) return;
    last.current = now;
    onScan(data);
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
        <View className="overflow-hidden rounded-2xl" style={{ height: continuous ? 280 : 220 }} accessibilityLabel="Camera. Point it at the bag tag.">
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr", "code128", "code39"] }} onBarcodeScanned={({ data }) => fromCamera(data)} />
        </View>
      ) : null}
      {cameraOk && !typing ? (
        <Button title="Tag won't scan? Type it" variant="ghost" onPress={() => setTyping(true)} />
      ) : (
        <View className={cameraOk ? "mt-3" : ""}>
          {cameraOk || Platform.OS === "web" ? null : (
            <Text variant="caption" className="mb-2">
              Camera access is off. Type the tag, or allow the camera in Settings.
            </Text>
          )}
          <Input label="Bag tag" value={manual} onChangeText={setManual} onSubmitEditing={submit} placeholder={BAG_TAG_EXAMPLE} autoCapitalize="characters" autoCorrect={false} />
          <Button title="Add bag" variant="secondary" disabled={!manual.trim()} onPress={submit} />
        </View>
      )}
    </View>
  );
}
