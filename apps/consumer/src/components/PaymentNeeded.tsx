import { useLastSeen } from "@/lib/lastSeen";
import { useOnline, useTryAgain } from "@/store/online";
import { View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, Button } from "@rapidual/ui";
import { dayLabel } from "@rapidual/shared";
import { currency } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
import type { UnpaidCharge } from "@/data/unpaidCharge";
import { receiptAttentionCopy } from "@/data/unpaidCharge";

export type { UnpaidCharge };

export function cardMark(brand: string, last4: string): string {
  return `${brand} •• ${last4}`;
}

export function speakMoney(cents: number): string {
  const dollars = Math.floor(Math.abs(cents) / 100);
  const rem = Math.abs(cents) % 100;
  const unit = dollars === 1 ? "dollar" : "dollars";
  if (rem === 0) return `${dollars} ${unit}`;
  const centUnit = rem === 1 ? "cent" : "cents";
  return `${dollars} ${unit} and ${rem} ${centUnit}`;
}

export function paymentNeededBody(charge: UnpaidCharge): string {
  return `We couldn't charge ${cardMark(charge.brand, charge.last4)} for ${currency(charge.amountCents / 100)}. Your bags are still coming back. We'll retry automatically.`;
}

export function paymentNeededAccessibilityLabel(charge: UnpaidCharge): string {
  return `Payment needed. We couldn't charge ${charge.brand} ending ${charge.last4} for ${speakMoney(charge.amountCents)}. Your bags are still coming back. We'll retry automatically.`;
}

export function verifyCardBody(charge: UnpaidCharge): string {
  return `Your bank needs to verify ${cardMark(charge.brand, charge.last4)} for ${currency(charge.amountCents / 100)} before this laundry charge can finish. Your bags are still coming back.`;
}

export function verifyCardAccessibilityLabel(charge: UnpaidCharge): string {
  return `Verify your card. Your bank needs to verify ${charge.brand} ending ${charge.last4} for ${speakMoney(charge.amountCents)}. Your bags are still coming back.`;
}

export { receiptAttentionCopy };

export function PaymentNeededBanner({
  charge,
  onUpdateCard,
  busy,
}: {
  charge: UnpaidCharge;
  onUpdateCard: () => void;
  busy?: boolean;
}) {
  const colors = useColors();
  return (
    <View>
      <View
        testID="payment-needed-banner"
        accessible
        accessibilityRole="text"
        accessibilityLabel={paymentNeededAccessibilityLabel(charge)}
        style={{ backgroundColor: colors.owedSoft, borderColor: colors.owed, borderWidth: 1.5, borderRadius: 18, padding: 16 }}
      >
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <View className="flex-row items-center">
            <Ionicons name="card" size={22} color={colors.owed} />
            <Text variant="heading" className="ml-2" style={{ color: colors.owed }}>Payment needed</Text>
          </View>
          <Text variant="body" className="mt-2" style={{ color: colors.ink }}>{paymentNeededBody(charge)}</Text>
        </View>
      </View>
      <Button
        testID="payment-update-card"
        title={busy ? "Updating card…" : "Update card"}
        accessibilityLabel={busy ? "Updating card" : "Update card"}
        accessibilityState={{ disabled: busy === true, busy: busy === true }}
        accessibilityRole="button"
        className="mt-3"
        style={{ minHeight: 44 }}
        disabled={busy}
        onPress={onUpdateCard}
      />
    </View>
  );
}

export function VerifyCardBanner({
  charge,
  onVerify,
  busy,
  message,
}: {
  charge: UnpaidCharge;
  onVerify: () => void;
  busy?: boolean;
  message?: string | null;
}) {
  const colors = useColors();
  return (
    <View>
      <View
        testID="verify-card-banner"
        accessible
        accessibilityRole="text"
        accessibilityLabel={verifyCardAccessibilityLabel(charge)}
        style={{ backgroundColor: colors.owedSoft, borderColor: colors.owed, borderWidth: 1.5, borderRadius: 18, padding: 16 }}
      >
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <View className="flex-row items-center">
            <Ionicons name="card" size={22} color={colors.owed} />
            <Text variant="heading" className="ml-2" style={{ color: colors.owed }}>Verify your card</Text>
          </View>
          <Text variant="body" className="mt-2" style={{ color: colors.ink }}>{verifyCardBody(charge)}</Text>
        </View>
      </View>
      <Button
        testID="verify-card-action"
        title={busy ? "Verifying…" : "Verify your card"}
        accessibilityLabel={busy ? "Verifying your card" : "Verify your card"}
        accessibilityHint="Opens your bank's check for this laundry charge"
        accessibilityState={{ disabled: busy === true, busy: busy === true }}
        className="mt-3"
        style={{ minHeight: 44 }}
        disabled={busy}
        onPress={onVerify}
      />
      {message ? (
        <Text
          testID="verify-card-message"
          variant="body"
          className="mt-3"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: colors.owed }}
        >
          {message}
        </Text>
      ) : null}
    </View>
  );
}

export function ChargeStatusToast({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View
      testID="verify-card-toast"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={message}
      style={{ backgroundColor: colors.successSoft, borderColor: colors.success, borderWidth: 1.5, borderRadius: 18, padding: 16 }}
    >
      <View className="flex-row items-center">
        <Ionicons name="checkmark-circle" size={22} color={colors.success} />
        <Text variant="heading" className="ml-2 flex-1" style={{ color: colors.success }}>{message}</Text>
      </View>
    </View>
  );
}

export function ChargeAttentionLoading() {
  const colors = useColors();
  return (
    <View
      testID="charge-attention-loading"
      accessible
      accessibilityRole="text"
      accessibilityLabel="Checking your payment"
      style={{ backgroundColor: colors.surface2, borderColor: colors.line, borderWidth: 1.5, borderRadius: 18, padding: 16 }}
    >
      <Text variant="heading" style={{ color: colors.ink }}>Checking your payment…</Text>
    </View>
  );
}

/** Nothing's wrong with their card, so it isn't red. The check runs again by itself. */
export function ChargeAttentionError({ onRetry }: { onRetry: () => void }) {
  const colors = useColors();
  useTryAgain(true, onRetry);
  return (
    <View
      testID="charge-attention-error"
      accessibilityRole="alert"
      accessibilityLabel="Some things didn't load. We can't reach Rapidual right now. We'll keep trying."
      className="flex-row items-center"
      style={{ backgroundColor: colors.surface2, borderRadius: 18, paddingLeft: 16, paddingRight: 8, paddingVertical: 8 }}
    >
      <Ionicons name="cloud-offline-outline" size={22} color={colors.ink3} />
      <View className="flex-1 mx-3">
        <Text variant="body" style={{ color: colors.ink, fontWeight: "600" }}>Some things didn't load</Text>
        <Text variant="caption">We'll keep trying.</Text>
      </View>
      <Button testID="charge-attention-retry" title="Try now" variant="ghost" accessibilityLabel="Try now" style={{ minHeight: 44 }} onPress={onRetry} />
    </View>
  );
}

export function VerifyingNotice({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View
      testID="verify-card-pending"
      accessible
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={message}
      style={{ backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1.5, borderRadius: 18, padding: 16 }}
    >
      <View accessible={false} importantForAccessibility="no-hide-descendants" className="flex-row items-center">
        <Ionicons name="time" size={22} color={colors.primary} />
        <Text variant="heading" className="ml-2 flex-1" style={{ color: colors.primary }}>{message}</Text>
      </View>
    </View>
  );
}

export function ChargeAttention({
  load,
  charge,
  busy,
  message,
  toast,
  notice,
  onVerify,
  onUpdateCard,
  onRetry,
  className = "",
}: {
  load: "loading" | "ready" | "error";
  charge: UnpaidCharge | null;
  busy?: boolean;
  message?: string | null;
  toast?: string | null;
  /** Calm status while the bank step settles. Never the red Verify banner. */
  notice?: string | null;
  onVerify: () => void;
  onUpdateCard: () => void;
  onRetry: () => void;
  className?: string;
}) {
  // With no signal there's nothing to check and no way to pay. The Offline note already says so.
  const offline = useOnline((s) => !s.online), stale = useLastSeen((s) => s.at !== null);
  if ((offline || stale) && load !== "ready") return null;
  if (load === "loading") {
    return (
      <View className={className}>
        <ChargeAttentionLoading />
      </View>
    );
  }
  if (load === "error") {
    return (
      <View className={className}>
        <ChargeAttentionError onRetry={onRetry} />
      </View>
    );
  }
  if (!charge && !toast && !notice) return null;
  return (
    <View className={className}>
      {notice ? <VerifyingNotice message={notice} /> : toast ? <ChargeStatusToast message={toast} /> : null}
      {charge?.kind === "authentication_required" ? (
        <View className={toast ? "mt-3" : ""}>
          <VerifyCardBanner charge={charge} busy={busy} message={message} onVerify={onVerify} />
        </View>
      ) : null}
      {charge?.kind === "payment_needed" ? (
        <View className={toast ? "mt-3" : ""}>
          <PaymentNeededBanner charge={charge} busy={busy} onUpdateCard={onUpdateCard} />
        </View>
      ) : null}
    </View>
  );
}

export function BlockedBooking({
  charge,
  onFix,
  busy,
}: {
  charge: UnpaidCharge;
  onFix: () => void;
  busy?: boolean;
}) {
  const colors = useColors();
  const amount = currency(charge.amountCents / 100);
  const bags = `${charge.bagCount} bag${charge.bagCount === 1 ? "" : "s"}`;
  return (
    <View className="flex-1">
      <View className="flex-1 px-5 items-center justify-center">
        <View
          className="items-center justify-center"
          style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: colors.owedSoft }}
        >
          <Ionicons name="card" size={32} color={colors.owed} />
        </View>
        <Text variant="title" className="mt-5 text-center" style={{ color: colors.owed }}>Payment needed</Text>
        <Text variant="body" className="mt-3 text-center" style={{ color: colors.ink }}>
          {`Your last order has an unpaid ${amount} charge on ${cardMark(charge.brand, charge.last4)}. Fix the payment to book again.`}
        </Text>
        <View
          className="mt-6 w-full"
          style={{ backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.line, padding: 16 }}
        >
          <Text variant="body" style={{ color: colors.ink }}>
            {`Unpaid order · ${dayLabel(charge.scheduledFor)} · ${bags} · ${amount}`}
          </Text>
        </View>
      </View>
      <View className="px-5 pb-4">
        <Button
          testID="payment-fix"
          title={busy ? "Fixing payment…" : "Fix payment"}
          accessibilityLabel="Fix payment"
          accessibilityRole="button"
          style={{ minHeight: 56 }}
          disabled={busy}
          onPress={onFix}
        />
      </View>
    </View>
  );
}

export function BookPickup({
  amount,
  onPress,
}: {
  amount: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      testID="payment-book-pickup"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Book pickup, unavailable. New bookings open once the payment is fixed. Double tap to fix payment."
      className="mx-5 mt-4"
    >
      <View className="rounded-full bg-orange-500/40 py-4 items-center" style={{ minHeight: 56 }}>
        <Text className="text-on-primary font-bold text-base">Book pickup</Text>
      </View>
      <Text variant="caption" className="text-center mt-2" style={{ color: colors.ink }}>
        {`New bookings open once the ${amount} payment is fixed.`}
      </Text>
    </Pressable>
  );
}
