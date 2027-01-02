import { useEffect, useRef, useState } from "react";
import { Keyboard, Linking, Platform, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { cleanBagTag, HAMPER_EXAMPLE } from "@rapidual/shared";
import { Button, Input, Text, useLargeText } from "@rapidual/ui";
import { ScanCamera } from "@/components/ScanCamera";

/** The camera reads the same code many times a second. */
const LOCK_MS = 1200;
/** A bag still in view after its scan is not a second scan. */
const SAME_CODE_MS = 5000;
/** Nothing read for this long, and something is in the way: a fold, a shadow, a phone that doesn't like white on black. */
export const SLOW_MS = 6000;

/**
 * Reads the code on a bag. Ours are white on black, which is the other way around from most, so there are three ways in:
 * the camera, the phone's own scanner when the camera is slow, and the letters under the square. Without a camera, the field shows right away.
 */
export function BagScanner({ onScan }: { onScan: (code: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const large = useLargeText();
  const [manual, setManual] = useState("");
  const [typing, setTyping] = useState(false);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const [broken, setBroken] = useState(false);
  const [slow, setSlow] = useState(false), [reads, setReads] = useState(0);
  // The phone's own scanner has the camera. Ours lets go of it until they're back.
  const [other, setOther] = useState(false);
  const listening = useRef<{ remove: () => void } | null>(null);
  useEffect(() => () => listening.current?.remove(), []);
  const cameraOk = Platform.OS !== "web" && permission?.granted === true && !broken && !other;

  useEffect(() => {
    if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  useEffect(() => {
    setSlow(false);
    if (!cameraOk) return;
    const wait = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(wait);
  }, [cameraOk, reads]);

  const fromCamera = (data: string) => {
    const code = data.trim();
    const now = Date.now();
    const since = now - last.current.at;
    if (!code || since < LOCK_MS || (code === last.current.code && since < SAME_CODE_MS)) return;
    last.current = { code, at: now };
    setReads((n) => n + 1);
    onScan(code);
  };
  const back = () => { listening.current?.remove(); listening.current = null; setOther(false); };
  const openTheirs = async () => {
    setOther(true);
    listening.current?.remove();
    listening.current = CameraView.onModernBarcodeScanned(({ data }) => {
      back();
      // Android closes it by itself.
      if (Platform.OS === "ios") void CameraView.dismissScanner().catch(() => undefined);
      fromCamera(data);
    });
    try { await CameraView.launchScanner({ barcodeTypes: ["qr"] }); } catch { back(); }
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
        <ScanCamera label="Camera. Point it at the square on the bag." types={["qr"]} onCode={fromCamera} onBroken={() => setBroken(true)} testID="bag-camera" />
      ) : null}
      {cameraOk && slow ? (
        <View className="mt-3" testID="bag-slow">
          <Text variant="body">Not reading? Pull the bag flat, and try the light.</Text>
          {CameraView.isModernBarcodeScannerAvailable ? <Button title="Try the phone's own scanner" size="md" variant="secondary" className="mt-2" testID="bag-other" onPress={() => void openTheirs()} /> : null}
        </View>
      ) : null}
      {cameraOk && !typing ? (
        <Button title="Code won't scan? Type it" testID="bag-tag-type" variant="ghost" onPress={() => setTyping(true)} />
      ) : (
        <View className={cameraOk ? "mt-3" : ""}>
          {other ? <Button title="Back to this camera" size="md" variant="ghost" className="mb-2" testID="bag-camera-back" onPress={back} /> : null}
          {cameraOk || other || Platform.OS === "web" ? null : (
            <View className="mb-2" testID="bag-camera-off">
              <Text variant="caption">{broken ? "The camera didn't start. Type the code, or try the camera again." : "Camera access is off. Type the code, or allow the camera in Settings."}</Text>
              <Button title={broken ? "Try the camera again" : "Open Settings"} size="md" variant="ghost" className="mt-1" onPress={() => { if (broken) setBroken(false); else Linking.openSettings().catch(() => undefined); }} testID="bag-camera-fix" />
            </View>
          )}
          {/* Side by side, because the keyboard covers whatever is under the field. */}
          <View className={large ? "" : "flex-row items-end"}>
            <Input
              testID="bag-tag-input"
              label="Code under the square"
              className={large ? "" : "flex-1 mr-2"}
              value={manual}
              onChangeText={setManual}
              onSubmitEditing={submit}
              returnKeyType="done"
              placeholder={HAMPER_EXAMPLE}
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
