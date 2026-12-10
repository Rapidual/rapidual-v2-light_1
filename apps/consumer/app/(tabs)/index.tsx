import { useCallback, useRef, useState } from "react";
import { View, Pressable } from "react-native";
import BottomSheet, { BottomSheetModal, BottomSheetScrollView } from "@gorhom/bottom-sheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { Button, EtaText, Text, useTheme } from "@rapidual/ui";
import { useSession } from "@/store/session";
import { useNotifications } from "@/store/notifications";
import { useImpact } from "@/store/impact";
import { useBooking } from "@/store/booking";
import { fetchUnpaidCharge, type UnpaidCharge } from "@/data/repo";
import { PaymentNeededBanner } from "@/components/PaymentNeeded";
import { fixUnpaidCharge } from "@/lib/payments";
import { HomeMap } from "@/components/home/HomeMap";
import { ImpactCard } from "@/components/home/ImpactCard";
import { BookingSheet } from "@/components/booking/BookingSheet";
import { dayLabel, money, priceView, spokenMoney, windowById } from "@/components/booking/model";
import type { BookingStep } from "@/store/booking";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function Home() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const sheetRef = useRef<BottomSheetModal>(null);
  const user = useSession((s) => s.user);
  const first = ((user?.user_metadata?.full_name as string | undefined) ?? "").split(" ")[0];
  const unread = useNotifications((s) => s.live ? s.items.filter((n) => !n.read).length : 0);
  const impactStatus = useImpact((s) => s.status);
  const snapshot = useImpact((s) => s.snapshot);
  const hydrateImpact = useImpact((s) => s.hydrate);
  const refreshBooking = useBooking((s) => s.refresh);
  const setStep = useBooking((s) => s.setStep);
  const addresses = useBooking((s) => s.addresses);
  const addressId = useBooking((s) => s.addressId);
  const dateISO = useBooking((s) => s.dateISO);
  const windowId = useBooking((s) => s.windowId);
  const bagCount = useBooking((s) => s.bagCount);
  const address = addresses.find((a) => a.id === addressId) ?? null;
  const window = windowById(windowId);
  const ready = Boolean(address && dateISO && window && bagCount);
  const price = bagCount && ready ? priceView(bagCount) : null;
  const isNew = impactStatus === "ready" && snapshot != null && snapshot.ordersCounted === 0 && snapshot.bagsWashed === 0;
  const hour = new Date().getHours();
  const [unpaid, setUnpaid] = useState<UnpaidCharge | null>(null);
  const [fixing, setFixing] = useState(false);

  useFocusEffect(useCallback(() => {
    void refreshBooking();
    void hydrateImpact();
    void fetchUnpaidCharge().then(setUnpaid);
  }, [refreshBooking, hydrateImpact]));

  const open = (step: BookingStep) => {
    setStep(step);
    sheetRef.current?.present();
  };

  const bookTitle = price ? `Book pickup · ${money(price.amountCents)} est.` : "Book pickup";

  return (
    <View className="flex-1 bg-bg">
      <HomeMap lat={address?.lat ?? null} lng={address?.lng ?? null} />
      <View className="absolute left-5 right-5 flex-row items-center" style={{ top: insets.top + 8 }}>
        <Pressable
          onPress={() => open(address ? "address" : "address")}
          accessibilityRole="button"
          accessibilityLabel={address ? `Pickup address, ${address.label}` : "Add a pickup address"}
          testID="home-address"
          className="flex-1 flex-row items-center bg-surface rounded-full px-3 mr-3"
          style={{ minHeight: 44, maxWidth: 260 }}
        >
          <Ionicons name="location" size={16} color={colors.primary} />
          <Text variant="headline" className="ml-2 flex-1" numberOfLines={1}>
            {address ? `${address.label} · ${address.line1}` : "Add address"}
          </Text>
          <Ionicons name="chevron-down" size={16} color={colors.ink} />
        </Pressable>
        <Pressable
          onPress={() => router.push("/notifications")}
          accessibilityRole="button"
          accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          testID="home-notifications"
          className="w-11 h-11 rounded-full bg-surface items-center justify-center"
        >
          <Ionicons name="notifications-outline" size={20} color={colors.ink} />
          {unread > 0 ? (
            <View className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-primary items-center justify-center">
              <Text className="text-on-primary text-[10px] font-bold">{unread}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      <BottomSheet
        snapPoints={["68%", "92%"]}
        enableDynamicSizing={false}
        index={0}
        backgroundStyle={{ backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28 }}
        handleIndicatorStyle={{ width: 36, height: 5, backgroundColor: colors.line }}
      >
      <BottomSheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <Text variant="title2">{isNew ? `Welcome${first ? `, ${first}` : ""}` : `${greeting(hour)}${first ? `, ${first}` : ""}`}</Text>
        {dateISO && window && !isNew ? (
          <EtaText variant="subhead" className="mt-1">Next pickup window: {dayLabel(dateISO)} · {window.label}</EtaText>
        ) : (
          <Text variant="subhead" className="mt-1">
            {isNew
              ? address ? "Your address is saved. Book your first pickup." : "Add an address to book your first pickup."
              : "Choose a pickup window"}
          </Text>
        )}
        {unpaid ? (
          <View className="mt-4">
            <PaymentNeededBanner
              charge={unpaid}
              busy={fixing}
              onUpdateCard={() => {
                setFixing(true);
                void fixUnpaidCharge(unpaid.orderId).finally(() => {
                  setFixing(false);
                  void fetchUnpaidCharge().then(setUnpaid);
                });
              }}
            />
          </View>
        ) : null}
        <View className="flex-row flex-wrap gap-2 mt-4">
          <Chip testID="home-chip-address" icon="location" label={address?.label ?? "Choose"} accessibilityLabel={address ? `Pickup address, ${address.label}` : "Pickup address, choose"} onPress={() => open("address")} />
          <Chip testID="home-chip-window" icon="calendar" eta label={dateISO && window ? `${dayLabel(dateISO).split(",")[0]} ${window.label}` : "Choose"} accessibilityLabel={dateISO && window ? `Pickup window, ${dayLabel(dateISO)}, ${window.label}` : "Pickup window, choose"} onPress={() => open("window")} />
          <Chip testID="home-chip-bags" icon="bag-handle" label={bagCount ? `${bagCount} bags` : "Choose"} accessibilityLabel={bagCount ? `Bags, ${bagCount}` : "Bags, choose"} onPress={() => open("bags")} />
        </View>
        <Button
          title={bookTitle}
          className="mt-4"
          testID="home-laundry"
          accessibilityLabel={price ? `Book pickup, estimated ${spokenMoney(price.amountCents)}` : "Book pickup"}
          priceOrEta={price != null}
          onPress={() => open("review")}
        />
        <ImpactCard
          state={
            impactStatus === "ready" && snapshot
              ? { status: "ok", data: snapshot }
              : impactStatus === "error"
                ? { status: "error" }
                : { status: "loading" }
          }
          onRetry={() => void hydrateImpact(true)}
          onDetails={() => router.push("/impact")}
        />
      </BottomSheetScrollView>
      </BottomSheet>
      <BookingSheet ref={sheetRef} onClose={() => sheetRef.current?.dismiss()} />
    </View>
  );
}

function Chip({
  testID, icon, label, accessibilityLabel, onPress, eta = false,
}: {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  eta?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      className="flex-row items-center bg-surface-2 rounded-full px-3"
      style={{ minHeight: 44 }}
    >
      <Ionicons name={icon} size={14} color={colors.primary} />
      {eta ? (
        <EtaText variant="footnote" className="ml-1">{label}</EtaText>
      ) : (
        <Text variant="footnote" className="ml-1">{label}</Text>
      )}
    </Pressable>
  );
}
