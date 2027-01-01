import { useEffect, useState } from "react";
import { ActivityIndicator, BackHandler, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  DELETE_ERROR_BODY,
  DELETE_ERROR_TITLE,
  activeDeletionBody,
  activeDeletionTitle,
  type DeletionBlock,
} from "../../utils/src/accountDeletion";

/** Reasons nothing was deleted that the customer can act on. */
const NOTICE: Record<string, string> = {
  payment_open: "A payment is still processing. Try again in a few minutes.",
  apple_canceled: "Nothing was deleted. Confirm with Apple to delete your account.",
};
import { Text } from "./Text";
import { palette } from "./theme/tokens";

export interface ActiveDeletion {
  bags: number;
  /** Already formatted, for example "Friday, May 1". The return day, or the pickup day while it's only booked. Null when there isn't one. */
  returnOn: string | null;
  /** Where the bags really are. */
  where?: DeletionBlock;
  /** Empty when there's nothing to track. */
  orderId: string;
  label: string;
}

/** What ends with the account, so nobody loses something they didn't know about. */
export interface EndsWithAccount { weekly: boolean; /** Credit they haven't used, like "$5.00". */ credit: string | null; driver: boolean }

export type DeletePhase = "ready" | "active" | "loading" | "checking" | "error" | "success";

const DELETED = ["Profile, email and phone", "Saved addresses", "Photos of your bags", "Impact numbers", "Saved cards"];

type Appearance = "light" | "dark";

const PALETTE: Record<Appearance, {
  bg: string;
  card: string;
  text: string;
  muted: string;
  line: string;
  navy: string;
  onNavy: string;
  danger: string;
  onDanger: string;
  errorText: string;
  banner: string;
  check: string;
  link: string;
}> = {
  light: {
    bg: palette.light.bg,
    card: palette.light.surface,
    text: palette.light.ink,
    muted: palette.light.ink2,
    line: palette.light.line,
    navy: palette.light.primary,
    onNavy: palette.light.onPrimary,
    link: palette.light.primary,
    danger: "#B3261E",
    onDanger: "#FFFFFF",
    errorText: "#B3261E",
    banner: "#FDECEC",
    check: "#0E9F6E",
  },
  dark: {
    bg: palette.dark.bg,
    card: palette.dark.surface,
    text: palette.dark.ink,
    muted: palette.dark.ink2,
    line: palette.dark.line,
    navy: palette.dark.surface2,
    onNavy: palette.dark.ink,
    link: palette.dark.primary,
    danger: "#B3261E",
    onDanger: "#FFFFFF",
    errorText: "#FFB4AB",
    banner: "#3A1414",
    check: "#34D399",
  },
};

function FooterButton({
  title,
  background,
  color,
  onPress,
  disabled,
  testID,
  accessibilityLabel,
}: {
  title: string;
  background: string;
  color: string;
  onPress: () => void;
  disabled?: boolean;
  testID: string;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled, busy: !!disabled && title === "Deleting…" }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 56,
        borderRadius: 28,
        paddingVertical: 8,
        paddingHorizontal: 16,
        backgroundColor: background,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.7 : 1,
      }}
    >
      <Text style={{ color, fontSize: 17, fontWeight: "700" }}>{title}</Text>
    </Pressable>
  );
}

export function DeleteAccountFlow({
  appearance,
  loadActive,
  loadEnds,
  submit,
  clearLocal,
  onTrack,
  onBackToAccount,
  onDone,
  onContactSupport,
  supportPhone,
  onPhase,
}: {
  appearance: Appearance;
  loadActive: () => Promise<ActiveDeletion | null>;
  loadEnds?: () => Promise<EndsWithAccount | null>;
  submit: () => Promise<{ ok: boolean; code?: string; nothingDeleted?: boolean; appleByHand?: boolean }>;
  clearLocal: () => Promise<void>;
  onTrack: (orderId: string) => void;
  onBackToAccount: () => void;
  onDone: () => void;
  onContactSupport: () => void;
  /** Shown on the button, so a device that can't call still has the number. */
  supportPhone: string;
  onPhase?: (phase: DeletePhase) => void;
}) {
  const ink = PALETTE[appearance];
  const [phase, setPhase] = useState<DeletePhase>("ready");
  const [active, setActive] = useState<ActiveDeletion | null>(null);
  const [partial, setPartial] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [phrase, setPhrase] = useState("");
  /** We couldn't take Rapidual off their Apple account for them. */
  const [ends, setEnds] = useState<EndsWithAccount | null>(null);
  const [appleStep, setAppleStep] = useState(false);

  const go = (next: DeletePhase) => {
    setPhase(next);
    onPhase?.(next);
  };

  /** The check for open orders didn't load. Nothing was tried, so "Try again" checks again. */
  const recheck = async () => {
    go("ready");
    setChecked(false);
    try {
      const row = await loadActive();
      setActive(row);
      if (row) go("active");
    } catch {
      go("error");
    }
    setChecked(true);
  };

  useEffect(() => {
    let live = true;
    void loadEnds?.().then((found) => { if (live) setEnds(found); }).catch(() => undefined);
    void loadActive().then((row) => {
      if (!live) return;
      setActive(row);
      setChecked(true);
      if (row) go("active");
    }).catch(() => {
      if (!live) return;
      setChecked(true);
      go("error");
    });
    return () => {
      live = false;
    };
    // Load once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => phase === "loading" || phase === "success");
    return () => sub.remove();
  }, [phase]);

  const onDelete = async () => {
    if (phrase !== "DELETE") return;
    go("loading");
    let result: { ok: boolean; code?: string; nothingDeleted?: boolean; appleByHand?: boolean };
    try {
      result = await submit();
    } catch {
      go("checking");
      return;
    }
    if (result.ok) {
      setAppleStep(result.appleByHand === true);
      go("success");
      return;
    }
    if (result.code === "order_active") {
      const row = await loadActive().catch(() => active);
      setActive(row);
      go("active");
      return;
    }
    const why = result.code ? NOTICE[result.code] : undefined;
    if (why) {
      setNotice(why);
      setPartial(false);
      go("error");
      return;
    }
    setNotice(null);
    setPartial(result.nothingDeleted === false);
    go("error");
  };

  const finish = async () => {
    await clearLocal();
    onDone();
  };

  return (
    <SafeAreaView testID="delete-account-screen" style={{ flex: 1, backgroundColor: ink.bg }} edges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 24 }}>
        <Text variant="title" style={{ color: ink.text }} accessibilityRole="header">Delete account</Text>

        {phase === "error" ? (
          <View
            testID="delete-account-error"
            accessibilityRole="alert"
            accessibilityLabel={`${DELETE_ERROR_TITLE}. ${notice ?? (partial ? "Try again to finish deleting your account." : DELETE_ERROR_BODY)}`}
            style={{ marginTop: 16, backgroundColor: ink.banner, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: ink.danger }}
          >
            <Text style={{ color: ink.errorText, fontWeight: "700", fontSize: 16 }}>{DELETE_ERROR_TITLE}</Text>
            <Text style={{ color: ink.text, marginTop: 6 }}>
              {notice ?? (partial ? "Try again to finish deleting your account." : DELETE_ERROR_BODY)}
            </Text>
          </View>
        ) : null}

        {phase === "success" ? (
          <View testID="delete-account-success" style={{ alignItems: "center", marginTop: 48 }}>
            <View
              accessibilityLabel="Account deleted"
              style={{
                width: 88,
                height: 88,
                borderRadius: 44,
                backgroundColor: `${ink.check}26`,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: ink.check, fontSize: 42, fontWeight: "700" }}>✓</Text>
            </View>
            <Text style={{ color: ink.text, fontSize: 28, fontWeight: "700", marginTop: 24, textAlign: "center" }}>
              Your account is deleted
            </Text>
            <Text style={{ color: ink.muted, fontSize: 16, marginTop: 8, textAlign: "center" }}>
              Thanks for trying Rapidual. You can sign up again anytime.
            </Text>
            {appleStep ? (
              <View testID="delete-account-apple-step" style={{ alignSelf: "stretch", marginTop: 24, backgroundColor: ink.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: ink.line }}>
                <Text accessibilityRole="header" style={{ color: ink.text, fontWeight: "700", fontSize: 17 }}>One last step with Apple</Text>
                <Text style={{ color: ink.muted, marginTop: 6, lineHeight: 22 }}>
                  Your Apple account still lists Rapidual. To remove it, open Settings, tap your name, then Sign in with Apple. Choose Rapidual, then stop using it.
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {phase === "active" && active ? (
          <View style={{ marginTop: 20 }}>
            <View testID="delete-account-active" style={{ backgroundColor: ink.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: ink.line }}>
              <Text testID="delete-account-active-title" style={{ color: ink.text, fontSize: 22, fontWeight: "700" }}>
                {activeDeletionTitle(active.where)}
              </Text>
              <Text style={{ color: ink.muted, marginTop: 8, lineHeight: 22 }}>
                {activeDeletionBody(active.bags, active.returnOn, active.where)}
              </Text>
            </View>
            <View style={{ marginTop: 12, backgroundColor: ink.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: ink.line }}>
              <Text style={{ color: ink.text, fontWeight: "700" }}>{active.label}</Text>
              <Text style={{ color: ink.muted, marginTop: 4 }}>{active.where === "store" ? "On its way" : active.where === "hold" || active.where === "driving" ? "Still open" : `${active.bags} ${active.bags === 1 ? "bag" : "bags"}`}{active.returnOn && active.where !== "store" ? ` · ${active.where === "booked" ? "pickup" : "back"} ${active.returnOn}` : ""}</Text>
              {active.orderId ? <Pressable
                testID="delete-account-track"
                accessibilityRole="button"
                accessibilityLabel="Track order"
                onPress={() => onTrack(active.orderId)}
                style={{ marginTop: 12, minHeight: 44, justifyContent: "center" }}
              >
                <Text style={{ color: ink.link, fontWeight: "700", fontSize: 16 }}>Track</Text>
              </Pressable> : null}
            </View>
          </View>
        ) : null}

        {phase === "ready" || phase === "loading" || (phase === "error" && !active) ? (
          <View style={{ marginTop: 16 }}>
            <Text style={{ color: ink.text, fontSize: 17, lineHeight: 24 }}>
              This permanently deletes your Rapidual account. You can't undo it.
            </Text>
            <Text style={{ color: ink.text, fontWeight: "700", marginTop: 20 }}>What we delete</Text>
            {DELETED.map((item) => (
              <Text key={item} style={{ color: ink.muted, marginTop: 8 }}>{`• ${item}`}</Text>
            ))}
            {ends && (ends.weekly || ends.credit) ? (
              <View testID="delete-account-ends">
                <Text style={{ color: ink.text, fontWeight: "700", marginTop: 20 }}>What ends today</Text>
                {ends.weekly ? <Text testID="delete-account-weekly" style={{ color: ink.muted, marginTop: 8 }}>• Your weekly pickups. Nothing else is booked or charged</Text> : null}
                {ends.credit ? <Text testID="delete-account-credit" style={{ color: ink.muted, marginTop: 8 }}>{`• ${ends.credit} of credit you haven't used`}</Text> : null}
              </View>
            ) : null}
            <Text style={{ color: ink.text, fontWeight: "700", marginTop: 20 }}>What we keep</Text>
            <Text style={{ color: ink.muted, marginTop: 8, lineHeight: 22 }}>
              Anonymized order and tax records, with name, contact details and address removed, kept only as long as the law requires.
            </Text>
            {ends?.driver ? <Text testID="delete-account-driver" style={{ color: ink.muted, marginTop: 8, lineHeight: 22 }}>Your driving pay, hours, and any accident report. California has us keep those, and an accident report has your name on it.</Text> : null}
            <Text style={{ color: ink.text, fontWeight: "700", marginTop: 20 }}>Type DELETE to confirm</Text>
            <TextInput
              testID="delete-account-confirm-input"
              accessibilityLabel="Type DELETE to confirm account deletion"
              value={phrase}
              onChangeText={setPhrase}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={phase !== "loading"}
              placeholder="DELETE"
              placeholderTextColor={ink.muted}
              style={{
                marginTop: 8,
                minHeight: 44,
                borderWidth: 1,
                borderColor: ink.line,
                borderRadius: 12,
                paddingHorizontal: 12,
                color: ink.text,
                backgroundColor: ink.card,
              }}
            />
          </View>
        ) : null}

        {phase === "checking" ? (
          <Text testID="delete-account-checking" accessibilityLabel="Checking whether the account was deleted" style={{ color: ink.text, marginTop: 20, fontSize: 17 }}>
            Checking…
          </Text>
        ) : null}

        {phase === "loading" ? (
          <View testID="delete-account-loading" accessibilityLabel="Deleting…" style={{ marginTop: 24, alignItems: "center" }}>
            <ActivityIndicator color={ink.danger} />
          </View>
        ) : null}
      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingBottom: 12, gap: 10 }}>
        {phase === "success" ? (
          <FooterButton
            title="Done"
            background={ink.navy}
            color={ink.onNavy}
            onPress={() => void finish()}
            testID="delete-account-done"
            accessibilityLabel="Done"
          />
        ) : null}
        {phase === "active" ? (
          <FooterButton
            title="Back to account"
            background={ink.navy}
            color={ink.onNavy}
            onPress={onBackToAccount}
            testID="delete-account-back"
            accessibilityLabel="Back to account"
          />
        ) : null}
        {(phase === "ready" && checked) || phase === "loading" ? (
          <FooterButton
            title={phase === "loading" ? "Deleting…" : "Delete account"}
            background={ink.danger}
            color={ink.onDanger}
            disabled={phase === "loading" || phrase !== "DELETE"}
            onPress={() => void onDelete()}
            testID="delete-account-delete"
            accessibilityLabel={phase === "loading" ? "Deleting…" : "Delete account"}
          />
        ) : null}
        {phase === "checking" ? (
          <FooterButton
            title="Try again"
            background={ink.navy}
            color={ink.onNavy}
            onPress={() => void onDelete()}
            testID="delete-account-try-again"
            accessibilityLabel="Try again"
          />
        ) : null}
        {phase === "error" ? (
          <>
            <FooterButton
              title="Try again"
              background={ink.danger}
              color={ink.onDanger}
              onPress={() => void (phrase === "DELETE" ? onDelete() : recheck())}
              testID="delete-account-try-again"
              accessibilityLabel="Try again"
            />
            <FooterButton
              title={`Call support ${supportPhone}`}
              background={ink.navy}
              color={ink.onNavy}
              onPress={onContactSupport}
              testID="delete-account-contact-support"
              accessibilityLabel={`Call support, ${supportPhone}`}
            />
          </>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
