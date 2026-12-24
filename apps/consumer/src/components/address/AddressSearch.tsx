import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Text, useThemeColors } from "@rapidual/ui";
import type { GeocodeCandidate, GeocodeResult } from "@rapidual/utils";
import { forwardGeocode } from "@/lib/mapboxGeocode";
import { BackButton } from "./chrome";

export type GeocodeFn = (query: string, signal: AbortSignal) => Promise<GeocodeResult>;

type Phase =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "results"; items: GeocodeCandidate[] }
  | { status: "empty" }
  | { status: "error" };

function rowsOf(result: GeocodeResult): Phase {
  if (!result.ok && result.reason === "ambiguous") return { status: "results", items: result.candidates };
  if (result.ok) return { status: "results", items: [result] };
  if (!result.ok && result.reason === "unavailable") return { status: "error" };
  return { status: "empty" };
}

function Highlight({ text, query, color }: { text: string; query: string; color: string }) {
  const needle = query.trim();
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0 || needle.length === 0) {
    return <Text style={[styles.street, { color }]}>{text}</Text>;
  }
  return (
    <Text style={[styles.street, { color }]}>
      {text.slice(0, at)}
      <Text style={styles.streetBold}>{text.slice(at, at + needle.length)}</Text>
      {text.slice(at + needle.length)}
    </Text>
  );
}

export function AddressSearch({
  geocode = forwardGeocode,
  initialQuery = "",
  title = "Where should we pick up?",
  onSelect,
  onBack,
}: {
  geocode?: GeocodeFn;
  initialQuery?: string;
  title?: string;
  onSelect: (candidate: GeocodeCandidate) => void;
  onBack: () => void;
}) {
  const colors = useThemeColors();
  const [query, setQuery] = useState(initialQuery);
  const [focused, setFocused] = useState(true);
  const [phase, setPhase] = useState<Phase>({ status: "idle" });
  const [retryToken, setRetryToken] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setPhase({ status: "idle" });
      return;
    }
    const id = ++request.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setPhase({ status: "loading" });
      void geocode(trimmed, controller.signal)
        .then((result) => {
          if (id !== request.current) return;
          const next = rowsOf(result);
          setPhase(next);
          if (next.status === "results") {
            AccessibilityInfo.announceForAccessibility(
              `${next.items.length} ${next.items.length === 1 ? "address" : "addresses"} found`,
            );
          } else if (next.status === "empty") {
            AccessibilityInfo.announceForAccessibility("We couldn't find that address");
          } else if (next.status === "error") {
            AccessibilityInfo.announceForAccessibility("Can't search right now");
          }
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === "AbortError") return;
          if (id !== request.current) return;
          setPhase({ status: "error" });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [geocode, query, retryToken]);

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <View style={styles.header}>
        <BackButton onPress={onBack} colors={colors} testID="address-back" />
      </View>
      <Text variant="display" style={[styles.title, { color: colors.ink }]} accessibilityRole="header">
        {title}
      </Text>
      <Text style={[styles.sub, { color: colors.ink2 }]}>We don't use your GPS location.</Text>
      <View
        style={[
          styles.field,
          {
            backgroundColor: colors.surface,
            borderColor: focused ? colors.primary : colors.line,
          },
        ]}
      >
        <Text style={{ color: colors.ink3, fontSize: 18 }}>⌕</Text>
        <TextInput
          testID="address-street"
          accessibilityRole="search"
          accessibilityLabel="Street address"
          accessibilityHint="Start typing a street address"
          autoFocus
          autoComplete="street-address"
          textContentType="fullStreetAddress"
          returnKeyType="search"
          value={query}
          onChangeText={setQuery}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { color: colors.ink }]}
          placeholderTextColor={colors.ink3}
        />
        {query.length > 0 ? (
          <Pressable
            testID="address-search-clear"
            accessibilityRole="button"
            accessibilityLabel="Clear address"
            onPress={() => setQuery("")}
            hitSlop={8}
          >
            <Text style={{ color: colors.ink3, fontSize: 18 }}>×</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
        {phase.status === "loading" ? (
          <View testID="address-state-loading" accessibilityLabel="Loading address suggestions" accessibilityState={{ busy: true }}>
            {[0, 1, 2].map((row) => (
              <View key={row} style={[styles.skeleton, { backgroundColor: colors.surface2 }]} />
            ))}
            <ActivityIndicator color={colors.primary} style={{ marginTop: 8 }} />
          </View>
        ) : null}

        {phase.status === "results" ? (
          <View testID="address-state-results" accessibilityRole="list">
            <Text style={[styles.eyebrow, { color: colors.ink3 }]}>ADDRESSES</Text>
            {phase.items.map((item, index) => (
              <Pressable
                key={`${item.mapboxId ?? item.fullAddress}-${index}`}
                testID={`address-suggestion-${index}`}
                accessibilityRole="button"
                accessibilityLabel={`${item.line1}, ${item.city}, ${item.state} ${item.zip}`}
                onPress={() => onSelect(item)}
                style={[styles.row, { borderBottomColor: colors.line }]}
              >
                <View style={[styles.tile, { backgroundColor: colors.primarySoft }]}>
                  <Text style={{ color: colors.primary }}>⌖</Text>
                </View>
                <View style={styles.rowText}>
                  <Highlight text={item.line1} query={query} color={colors.ink} />
                  <Text style={[styles.city, { color: colors.ink2 }]}>
                    {item.city}
                    {item.state ? `, ${item.state}` : ""} {item.zip}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}

        {phase.status === "empty" ? (
          <View testID="address-state-empty" style={styles.message}>
            <Text style={[styles.messageIcon, { color: colors.primary }]}>⌕</Text>
            <Text style={[styles.messageTitle, { color: colors.ink }]}>We couldn't find that address</Text>
            <Text style={[styles.messageBody, { color: colors.ink2 }]}>
              Check the street number and spelling. Add your unit later. PO boxes can't be used for pickup.
            </Text>
          </View>
        ) : null}

        {phase.status === "error" ? (
          <View testID="address-state-error" accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.errorCard, { backgroundColor: colors.dangerSoft, borderColor: colors.danger }]}>
            <Text style={[styles.messageTitle, { color: colors.danger }]}>Can't search right now</Text>
            <Text style={[styles.messageBody, { color: colors.danger }]}>
              Check your connection. Your text is kept.
            </Text>
            <Pressable
              testID="address-search-retry"
              accessibilityRole="button"
              accessibilityLabel="Try again"
              onPress={() => setRetryToken((token) => token + 1)}
              style={styles.retry}
            >
              <Text style={{ color: colors.ink, fontWeight: "600" }}>Try again</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 20 },
  header: { paddingTop: 8, marginBottom: 12 },
  title: { fontSize: 34, lineHeight: 40, fontWeight: "700" },
  sub: { fontSize: 17, lineHeight: 24, marginTop: 8, marginBottom: 16 },
  field: {
    minHeight: 56,
    borderRadius: 16,
    borderWidth: 2,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: { flex: 1, minWidth: 0, fontSize: 17, paddingVertical: 12 },
  list: { paddingTop: 20, paddingBottom: 32 },
  eyebrow: { fontSize: 12, fontWeight: "600", letterSpacing: 0.6, marginBottom: 8 },
  row: { minHeight: 62, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  tile: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginRight: 12 },
  rowText: { flex: 1 },
  street: { fontSize: 17, lineHeight: 22 },
  streetBold: { fontWeight: "700" },
  city: { fontSize: 15, lineHeight: 20, marginTop: 2 },
  skeleton: { height: 56, borderRadius: 12, marginBottom: 10 },
  message: { alignItems: "center", paddingTop: 48, paddingHorizontal: 12 },
  messageIcon: { fontSize: 28, marginBottom: 12 },
  messageTitle: { fontSize: 20, lineHeight: 26, fontWeight: "700", textAlign: "center" },
  messageBody: { fontSize: 16, lineHeight: 22, textAlign: "center", marginTop: 8 },
  errorCard: { borderWidth: 1, borderRadius: 16, padding: 16, marginTop: 16 },
  retry: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 8 },
});
