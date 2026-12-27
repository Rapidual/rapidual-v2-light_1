import { useState } from "react";
import { Pressable, View } from "react-native";
import { CameraView, type BarcodeType } from "expo-camera";
import Ionicons from "@expo/vector-icons/Ionicons";
import { tick } from "@/lib/haptics";

/** Points at a code: corners to line it up in, and a light for a dim shelf, a stockroom, or a porch at night. */
export function ScanCamera({ label, types, onCode, looking = false, height = 260, testID }: { /** Read by VoiceOver, as in "Camera. Point it at a barcode." */ label: string; types: BarcodeType[]; onCode: (code: string) => void; /** While the last one is being looked up. */ looking?: boolean; height?: number; testID: string }) {
  const [torch, setTorch] = useState(false);
  return (
    <View className="overflow-hidden rounded-2xl" style={{ height }}>
      <CameraView accessible accessibilityLabel={label} style={{ flex: 1 }} facing="back" enableTorch={torch} barcodeScannerSettings={{ barcodeTypes: types }} onBarcodeScanned={({ data }) => onCode(data)} />
      <Aim looking={looking} />
      <Pressable
        onPress={() => { tick(); setTorch(!torch); }} accessibilityRole="switch" accessibilityState={{ checked: torch }} accessibilityLabel="Light" testID={`${testID}-light`}
        style={{ position: "absolute", right: 12, bottom: 12, width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: torch ? "#FFFFFF" : "rgba(0,0,0,0.55)" }}
      >
        <Ionicons name={torch ? "flash" : "flash-outline"} size={22} color={torch ? "#101828" : "#FFFFFF"} />
      </Pressable>
    </View>
  );
}

/** Four corners. They turn yellow while it looks one up. */
function Aim({ looking }: { looking: boolean }) {
  const corner = (at: object, on: object) => <View style={[{ position: "absolute", width: 34, height: 34, borderColor: looking ? "#FFC61E" : "rgba(255,255,255,0.9)" }, at, on]} />;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "absolute", left: "12%", right: "12%", top: "20%", bottom: "20%" }}>
      {corner({ left: 0, top: 0 }, { borderLeftWidth: 4, borderTopWidth: 4, borderTopLeftRadius: 12 })}
      {corner({ right: 0, top: 0 }, { borderRightWidth: 4, borderTopWidth: 4, borderTopRightRadius: 12 })}
      {corner({ left: 0, bottom: 0 }, { borderLeftWidth: 4, borderBottomWidth: 4, borderBottomLeftRadius: 12 })}
      {corner({ right: 0, bottom: 0 }, { borderRightWidth: 4, borderBottomWidth: 4, borderBottomRightRadius: 12 })}
    </View>
  );
}
