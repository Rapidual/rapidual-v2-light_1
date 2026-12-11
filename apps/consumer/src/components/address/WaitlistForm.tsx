import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { serviceAreaCityList } from "@rapidual/shared";
import { useThemeColors } from "@rapidual/ui";
import {
  isValidEmail,
  isValidPhone,
  joinWaitlist,
  maskEmail,
  maskPhone,
  type WaitlistJoinResult,
} from "@/lib/waitlist";
import { BackButton, FlowButton } from "./chrome";

type Channel = "email" | "phone";
type Phase = "form" | "invalid" | "exists" | "success" | "error";

export function WaitlistForm({
  zip,
  addressLine,
  lat,
  lng,
  initialEmail = "",
  join = joinWaitlist,
  onDone,
  onDifferent,
  onBack,
}: {
  zip: string;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
  initialEmail?: string;
  join?: (input: {
    email: string | null;
    phone: string | null;
    zip: string;
    addressLine: string | null;
    lat: number | null;
    lng: number | null;
  }) => Promise<WaitlistJoinResult>;
  onDone: () => void;
  onDifferent: () => void;
  onBack: () => void;
}) {
  const colors = useThemeColors();
  const stacked = PixelRatio.getFontScale() >= 1.3;
  const [channel, setChannel] = useState<Channel>("email");
  const [email, setEmail] = useState(initialEmail);
  const [phone, setPhone] = useState("");
  const [phase, setPhase] = useState<Phase>("form");
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  useEffect(() => {
    if (initialEmail && !email) setEmail(initialEmail);
  }, [email, initialEmail]);

  const submit = async () => {
    const emailValue = email.trim();
    const phoneOk = isValidPhone(phone);
    const emailOk = isValidEmail(emailValue);
    if (channel === "email" && !emailOk) {
      setFieldError("Enter a valid email");
      setPhase("invalid");
      AccessibilityInfo.announceForAccessibility("Enter a valid email");
      return;
    }
    if (channel === "phone" && !phoneOk) {
      setFieldError("Enter a 10-digit phone number");
      setPhase("invalid");
      AccessibilityInfo.announceForAccessibility("Enter a 10-digit phone number");
      return;
    }
    setFieldError(null);
    setSubmitting(true);
    const result = await join({
      email: channel === "email" ? emailValue : null,
      phone: channel === "phone" ? phone : null,
      zip,
      addressLine,
      lat,
      lng,
    });
    setSubmitting(false);
    if (!result.ok) {
      if (result.reason === "invalid_email") {
        setFieldError("Enter a valid email");
        setPhase("invalid");
        return;
      }
      if (result.reason === "invalid_phone") {
        setFieldError("Enter a 10-digit phone number");
        setPhase("invalid");
        return;
      }
      setPhase("error");
      AccessibilityInfo.announceForAccessibility("We couldn't join the waitlist");
      return;
    }
    if (result.status === "exists") {
      setPhase("exists");
      AccessibilityInfo.announceForAccessibility(`You're already on the list for ${zip}`);
      return;
    }
    setPhase("success");
    AccessibilityInfo.announceForAccessibility("You're on the list");
  };

  const masked = channel === "phone" ? maskPhone(phone) : maskEmail(email.trim());

  if (phase === "success") {
    return (
      <View testID="waitlist-state-success" style={[styles.screen, { backgroundColor: colors.bg }]}>
        <View style={styles.success}>
          <View style={[styles.bigCheck, { backgroundColor: colors.primary }]}>
            <Text style={{ color: colors.onPrimary, fontSize: 36 }}>✓</Text>
          </View>
          <Text style={[styles.title, { color: colors.ink, textAlign: "center" }]}>You're on the list</Text>
          <Text style={[styles.body, { color: colors.ink2, textAlign: "center" }]}>
            We'll {channel === "phone" ? "text" : "email"} you at {masked} when we reach {zip}.
          </Text>
          <View style={[styles.cities, { borderColor: colors.line }]}>
            <Text style={{ color: colors.ink, fontSize: 16, lineHeight: 22 }}>
              <Text style={{ fontWeight: "700" }}>Right now we pick up in: </Text>
              {serviceAreaCityList()}.
            </Text>
          </View>
        </View>
        <View style={styles.footer}>
          <FlowButton title="Done" testID="waitlist-done" colors={colors} onPress={onDone} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <View style={styles.header}>
        <BackButton onPress={onBack} colors={colors} testID="waitlist-back" />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <View style={[styles.pinDisc, { backgroundColor: colors.primarySoft }]}>
          <Text style={{ color: colors.primary, fontSize: 28 }}>⌖</Text>
        </View>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink, textAlign: "center" }]}>
          We're not on your street yet
        </Text>
        <Text style={[styles.body, { color: colors.ink2, textAlign: "center" }]}>
          Rapidual is starting in a few Orange County neighborhoods. Join the waitlist and we'll let you know as soon as we reach {zip}.
        </Text>
        <View style={styles.zipRow}>
          <Text style={{ color: colors.ink2 }}>Waitlist for</Text>
          <View testID="waitlist-zip" accessibilityRole="text" accessibilityLabel={`ZIP ${zip}`} style={[styles.zipChip, { backgroundColor: colors.surface2 }]}>
            <Text style={{ color: colors.ink, fontWeight: "600" }}>ZIP {zip}</Text>
          </View>
        </View>

        {phase === "exists" ? (
          <View testID="waitlist-state-exists" accessibilityLiveRegion="polite" style={[styles.info, { backgroundColor: colors.surface2 }]}>
            <Text style={{ color: colors.ink, fontWeight: "700" }}>You're already on the list for {zip}</Text>
            <Text style={{ color: colors.ink2, marginTop: 4 }}>
              We'll {channel === "phone" ? "text" : "email"} {masked} when we reach your area. No need to sign up again.
            </Text>
          </View>
        ) : (
          <View testID="waitlist-state-form">
            <View style={[stacked ? styles.tabsStacked : styles.tabs, { backgroundColor: colors.surface2 }]}>
              {(["email", "phone"] as const).map((item) => {
                const selected = channel === item;
                return (
                  <Pressable
                    key={item}
                    testID={item === "email" ? "waitlist-contact-email" : "waitlist-contact-phone"}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    accessibilityLabel={item === "email" ? "Email" : "Phone"}
                    onPress={() => {
                      setChannel(item);
                      setFieldError(null);
                      setPhase("form");
                    }}
                    style={[
                      styles.tab,
                      stacked ? { width: "100%" } : { flex: 1 },
                      selected ? { backgroundColor: colors.surface } : null,
                    ]}
                  >
                    <Text style={{ color: colors.ink, fontWeight: selected ? "700" : "500" }}>
                      {item === "email" ? "Email" : "Phone"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {channel === "email" ? (
              <TextInput
                testID="waitlist-email"
                accessibilityLabel="Email"
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                value={email}
                onChangeText={(value) => {
                  setEmail(value);
                  if (phase === "invalid") setPhase("form");
                }}
                style={[
                  styles.field,
                  { color: colors.ink, borderColor: phase === "invalid" ? colors.danger : colors.line, backgroundColor: colors.surface },
                ]}
              />
            ) : (
              <TextInput
                testID="waitlist-phone"
                accessibilityLabel="Phone number"
                keyboardType="phone-pad"
                textContentType="telephoneNumber"
                value={phone}
                onChangeText={(value) => {
                  setPhone(value);
                  if (phase === "invalid") setPhase("form");
                }}
                style={[
                  styles.field,
                  { color: colors.ink, borderColor: phase === "invalid" ? colors.danger : colors.line, backgroundColor: colors.surface },
                ]}
              />
            )}
            {phase === "invalid" && fieldError ? (
              <Text testID="waitlist-state-invalid" accessibilityLiveRegion="polite" style={{ color: colors.danger, marginTop: 8 }}>
                {fieldError}
              </Text>
            ) : null}
            <Text style={{ color: colors.ink2, marginTop: 10, fontSize: 14 }}>
              We'll only message you about Rapidual coming to your area.
            </Text>
          </View>
        )}

        {phase === "error" ? (
          <View testID="waitlist-state-error" accessibilityLiveRegion="polite" style={{ marginTop: 12 }}>
            <Text style={{ color: colors.danger }}>We couldn't join the waitlist. Nothing was saved.</Text>
            <Pressable testID="waitlist-retry" accessibilityRole="button" accessibilityLabel="Try again" onPress={() => void submit()} style={styles.retry}>
              <Text style={{ color: colors.primary, fontWeight: "700" }}>Try again</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        {phase === "exists" ? (
          <FlowButton title="Done" testID="waitlist-done" colors={colors} onPress={onDone} />
        ) : (
          <FlowButton title="Join waitlist" loading={submitting} testID="waitlist-join" colors={colors} onPress={() => void submit()} />
        )}
        <FlowButton title="Try a different address" tone="text" testID="waitlist-different" colors={colors} onPress={onDifferent} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 8 },
  scroll: { paddingHorizontal: 20, paddingBottom: 24 },
  pinDisc: { width: 72, height: 72, borderRadius: 36, alignSelf: "center", alignItems: "center", justifyContent: "center", marginTop: 12 },
  title: { fontSize: 32, lineHeight: 38, fontWeight: "700", marginTop: 16 },
  body: { fontSize: 17, lineHeight: 24, marginTop: 10 },
  zipRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 18 },
  zipChip: { borderRadius: 16, paddingHorizontal: 12, minHeight: 36, justifyContent: "center" },
  tabs: { flexDirection: "row", borderRadius: 14, padding: 4, marginTop: 18 },
  tabsStacked: { borderRadius: 14, padding: 4, marginTop: 18, gap: 4 },
  tab: { minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  field: { minHeight: 56, borderWidth: 1, borderRadius: 16, paddingHorizontal: 16, marginTop: 12, fontSize: 17 },
  info: { borderRadius: 16, padding: 14, marginTop: 18 },
  retry: { minHeight: 44, justifyContent: "center" },
  success: { flex: 1, paddingHorizontal: 20, justifyContent: "center" },
  bigCheck: { width: 104, height: 104, borderRadius: 52, alignSelf: "center", alignItems: "center", justifyContent: "center" },
  cities: { borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 20 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, gap: 4 },
});
