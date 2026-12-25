import { useState } from "react";
import { AccessibilityInfo, KeyboardAvoidingView, PixelRatio, Platform, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { pinIsFar, type GeocodeCandidate } from "@rapidual/utils";
import { Text, useThemeColors } from "@rapidual/ui";
import { checkServiceArea, type ServiceAreaDecision } from "@/lib/serviceAreaCheck";
import { BackButton, FlowButton } from "./chrome";
import { PinMap } from "./PinMap";

type Phase = "ready" | "checking" | "error" | "in_area" | "out_of_area";

const LABELS = ["Home", "Work", "Other"] as const;

export function PinConfirm({
  address,
  pin,
  label,
  unit,
  onPin,
  onLabel,
  onUnit,
  onBack,
  onSave,
  onOutOfArea,
  check = checkServiceArea,
}: {
  address: GeocodeCandidate;
  pin: { lat: number; lng: number };
  label: (typeof LABELS)[number];
  unit: string;
  onPin: (pin: { lat: number; lng: number }) => void;
  onLabel: (label: (typeof LABELS)[number]) => void;
  onUnit: (unit: string) => void;
  onBack: () => void;
  /** What went wrong, or null once it's saved. */
  onSave: () => string | null | Promise<string | null>;
  onOutOfArea: () => void;
  check?: (zip: string, lat: number, lng: number) => Promise<ServiceAreaDecision>;
}) {
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const mapHeight = Math.round(height * (PixelRatio.getFontScale() >= 1.3 ? 0.3 : 0.44));
  const [phase, setPhase] = useState<Phase>("ready");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const far = pinIsFar(address, pin);
  const locked = phase === "checking";

  const runCheck = async () => {
    setPhase("checking");
    const decision = await check(address.zip, pin.lat, pin.lng);
    if (!decision.ok || decision.reason === "outside_bounds" || decision.reason === "invalid_zip") {
      setPhase("error");
      AccessibilityInfo.announceForAccessibility("We couldn't check your area");
      return;
    }
    if (!decision.inServiceArea) {
      setPhase("out_of_area");
      AccessibilityInfo.announceForAccessibility("We're not on your street yet");
      return;
    }
    setPhase("in_area");
    AccessibilityInfo.announceForAccessibility("You're on our route");
  };

  const helper =
    phase === "checking"
      ? "Pin locked while we check"
      : "Move the map so the pin is on your door";

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={{ height: mapHeight }}>
        <PinMap latitude={pin.lat} longitude={pin.lng} locked={locked} onMove={onPin} />
        <View style={styles.backFloat}>
          <BackButton onPress={onBack} colors={colors} testID="pin-back" />
        </View>
        <View testID="pin-helper" style={[styles.helper, { backgroundColor: colors.surface }]}>
          <Text style={{ color: colors.ink, fontSize: 15 }}>⌖  {helper}</Text>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        {phase !== "in_area" && phase !== "out_of_area" ? (
          <>
            <Text style={[styles.eyebrow, { color: colors.ink3 }]}>PICKUP ADDRESS</Text>
            <Text style={[styles.address, { color: colors.ink }]}>{address.line1}</Text>
            <Text style={{ color: colors.ink2, fontSize: 16, marginTop: 4 }}>
              {address.city}
              {address.state ? `, ${address.state}` : ""} {address.zip}
            </Text>
            <TextInput
              testID="pin-unit"
              accessibilityLabel="Apartment, unit, or gate code"
              value={unit}
              onChangeText={onUnit}
              placeholder="Apt, unit or gate code (optional)"
              placeholderTextColor={colors.ink3}
              style={[styles.unit, { borderColor: colors.line, color: colors.ink }]}
            />
            <View style={styles.labels}>
              <Text style={{ color: colors.ink2, marginRight: 8 }}>Label</Text>
              {LABELS.map((item) => {
                const selected = item === label;
                return (
                  <Pressable
                    key={item}
                    testID={`pin-label-${item.toLowerCase()}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={item}
                    onPress={() => onLabel(item)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: selected ? colors.primary : colors.surface2,
                      },
                    ]}
                  >
                    <Text style={{ color: selected ? colors.onPrimary : colors.ink, fontWeight: "600" }}>{item}</Text>
                  </Pressable>
                );
              })}
            </View>
            {far ? (
              <Text testID="pin-state-far" style={{ color: colors.ink2, marginTop: 8 }}>
                The pin is far from the address — is this right?
              </Text>
            ) : null}
          </>
        ) : null}

        {phase === "checking" ? (
          <Text testID="pin-state-checking" style={{ color: colors.ink2, marginTop: 12 }}>
            Checking that we pick up at this address.
          </Text>
        ) : null}

        {phase === "error" ? (
          <View testID="pin-state-error" accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.banner, { backgroundColor: colors.dangerSoft, borderColor: colors.danger }]}>
            <Text style={{ color: colors.danger, fontWeight: "700", fontSize: 16 }}>We couldn't check your area</Text>
            <Text style={{ color: colors.danger, marginTop: 4 }}>
              We can't book until we confirm it. Nothing was saved.
            </Text>
          </View>
        ) : null}

        {phase === "in_area" ? (
          <View testID="pin-state-in-area" accessibilityLiveRegion="polite">
            <View style={[styles.check, { backgroundColor: colors.primarySoft }]}>
              <Text style={{ color: colors.primary, fontSize: 22 }}>✓</Text>
            </View>
            <View style={[styles.pill, { backgroundColor: colors.primarySoft }]}>
              <Text style={{ color: colors.primary, fontWeight: "700", fontSize: 13 }}>IN SERVICE AREA</Text>
            </View>
            <Text style={[styles.address, { color: colors.ink, marginTop: 12 }]}>You're on our route</Text>
            <Text style={{ color: colors.ink2, marginTop: 6 }}>
              {address.line1}, {address.city}, {address.state} {address.zip}
            </Text>
            <View style={[styles.note, { backgroundColor: colors.surface2 }]}>
              <Text style={{ color: colors.ink, fontSize: 15, lineHeight: 21 }}>
                Your route day isn't set yet. You'll pick a window when you book.
              </Text>
            </View>
          </View>
        ) : null}

        {phase === "out_of_area" ? (
          <View testID="pin-state-out" accessibilityLiveRegion="polite">
            <Text style={[styles.address, { color: colors.ink }]}>We're not on your street yet</Text>
            <Text style={{ color: colors.ink2, marginTop: 8, fontSize: 16, lineHeight: 22 }}>
              Rapidual is starting in a few Orange County neighborhoods. Join the waitlist and we'll let you know as soon as we reach {address.zip}.
            </Text>
          </View>
        ) : null}
      </View>

      <View style={[styles.footer, { backgroundColor: colors.bg }]}>
        {phase === "ready" || phase === "checking" ? (
          <FlowButton
            title={phase === "checking" ? "Checking service area..." : "Confirm location"}
            accessibilityLabel={phase === "checking" ? "Checking service area" : "Use this location"}
            loading={phase === "checking"}
            testID="pin-confirm"
            colors={colors}
            onPress={() => void runCheck()}
          />
        ) : null}
        {phase === "error" ? (
          <FlowButton title="Try again" testID="pin-retry" colors={colors} onPress={() => void runCheck()} />
        ) : null}
        {phase === "in_area" && problem ? (
          <Text testID="address-save-problem" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 16, marginBottom: 12 }}>{problem}</Text>
        ) : null}
        {phase === "in_area" ? (
          <FlowButton
            title="Save address"
            loading={saving}
            testID="address-save"
            colors={colors}
            onPress={() => {
              setSaving(true);
              setProblem(null);
              void Promise.resolve(onSave()).then(setProblem, () => setProblem("Couldn't save that address. Try again.")).finally(() => setSaving(false));
            }}
          />
        ) : null}
        {phase === "out_of_area" ? (
          <FlowButton title="Join the waitlist" testID="pin-waitlist" colors={colors} onPress={onOutOfArea} />
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  backFloat: { position: "absolute", top: 12, left: 16 },
  helper: {
    position: "absolute",
    top: 64,
    left: 64,
    right: 16,
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  card: {
    flex: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    marginTop: -20,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  eyebrow: { fontSize: 12, fontWeight: "600", letterSpacing: 0.6 },
  address: { fontSize: 28, lineHeight: 34, fontWeight: "700", marginTop: 6 },
  unit: { minHeight: 56, borderWidth: 1, borderRadius: 16, paddingHorizontal: 16, marginTop: 16, fontSize: 16 },
  labels: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 16 },
  chip: { minHeight: 44, paddingHorizontal: 16, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  banner: { borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 16 },
  check: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  pill: { alignSelf: "flex-start", borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, marginTop: 12 },
  note: { borderRadius: 16, padding: 14, marginTop: 16 },
  footer: { paddingHorizontal: 20, paddingBottom: 20, paddingTop: 8 },
});
