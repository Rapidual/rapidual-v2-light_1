import { useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, Text, useLargeText, useScrollEnd, Skeleton } from "@rapidual/ui";
import { BagCountPanel } from "@/staff/components/BagCountPanel";
import { CarePanel } from "@/staff/components/CarePanel";
import { StaffPhoto } from "@/staff/components/StaffPhoto";
import type { ProblemReport } from "@/staff/data/reports";
import { useReports } from "@/staff/data/useReports";
import { colors } from "@/staff/theme/tokens";

/** Admin: what customers reported, newest first. */
export default function Reports() {
  const scrollEnd = useScrollEnd();
  const large = useLargeText();
  const [resolved, setResolved] = useState(false);
  const { reports, status, message, refreshing, busyId, load, refresh, move } = useReports(resolved);

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]} testID="reports-screen">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: scrollEnd }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.primary} />}
      >
        <Text variant="title" className="pt-3 mb-4">Reports</Text>

        <View className={`${large ? "" : "flex-row "}rounded-2xl bg-navy-600 p-1 mb-5`} accessibilityRole="tablist">
          {[false, true].map((value) => (
            <Pressable
              key={String(value)}
              onPress={() => setResolved(value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: resolved === value }}
              accessibilityLabel={value ? "Resolved reports" : "Open reports"}
              testID={value ? "reports-resolved" : "reports-open"}
              className={`${large ? "" : "flex-1 "}items-center justify-center rounded-xl ${resolved === value ? "bg-primary" : ""}`}
              style={{ minHeight: 44 }}
            >
              <Text variant="label" style={{ color: resolved === value ? colors.onPrimary : colors.ink2 }}>{value ? "Resolved" : "Open"}</Text>
            </Pressable>
          ))}
        </View>

        {message ? <Text variant="body" className="text-danger mb-4" accessibilityRole="alert" testID="reports-message">{message}</Text> : null}

        {status === "loading" ? (
          <Skeleton label="Loading reports" testID="reports-loading" />
        ) : status === "error" ? (
          <Button title="Try again" variant="secondary" onPress={() => void load()} testID="reports-retry" />
        ) : reports.length === 0 ? (
          <Card className="items-center py-10" testID="reports-empty">
            <Ionicons name={resolved ? "archive-outline" : "checkmark-circle-outline"} size={36} color={colors.ink3} />
            <Text variant="heading" className="mt-3">{resolved ? "Nothing resolved yet" : "No open reports"}</Text>
            <Text variant="caption" className="mt-1 text-center">{resolved ? "Reports you resolve show here." : "New reports show here and go to your email."}</Text>
          </Card>
        ) : (
          reports.map((report) => (
            <ReportCard key={report.id} report={report} busy={busyId === report.id} disabled={busyId !== null} onMove={() => void move(report.id)} onAnswered={() => void load()} />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ReportCard({ report, busy, disabled, onMove, onAnswered }: { report: ProblemReport; busy: boolean; disabled: boolean; onMove: () => void; onAnswered: () => void }) {
  const phone = report.customerPhone;
  const move = (
    <Button
      title={report.resolved ? "Reopen" : "Mark resolved"}
      variant={report.resolved ? "secondary" : "primary"}
      className="mt-3"
      loading={busy}
      disabled={disabled}
      onPress={onMove}
      testID={`report-move-${report.id}`}
    />
  );
  return (
    <Card className="mb-4" testID={`report-${report.id}`}>
      <Text variant="heading">{report.issue}</Text>
      <Text variant="caption" className="mt-1">
        {[report.customerName, report.orderNumber ? `${report.storeOrder ? "Store order" : "Order"} ${report.orderNumber}` : null, momentLabel(report.createdAt)].filter(Boolean).join(" · ")}
      </Text>
      <Text variant="body" className="mt-3">{report.details ?? "No details added."}</Text>
      {report.photoPath ? <StaffPhoto path={report.photoPath} /> : null}
      {report.emailFailed ? <Text variant="caption" className="mt-3 text-danger">The email for this report didn't go out.</Text> : null}
      {phone ? (
        <Pressable
          onPress={() => { Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => undefined); }}
          accessibilityRole="link"
          accessibilityLabel={`Call ${report.customerName}, ${phone}`}
          style={{ minHeight: 44 }}
          className="flex-row items-center mt-2"
        >
          <Ionicons name="call" size={18} color={colors.primary} />
          <Text variant="body" className="ml-2 text-primary">{phone}</Text>
        </Pressable>
      ) : null}
      {report.bagCount ? (
        <BagCountPanel claimId={report.id} customer={report.customerName} resolved={report.resolved} onDone={onAnswered} />
      ) : report.care ? (
        <CarePanel claimId={report.id} customer={report.customerName} resolved={report.resolved} onDone={onAnswered} ordinary={move} />
      ) : move}
    </Card>
  );
}
