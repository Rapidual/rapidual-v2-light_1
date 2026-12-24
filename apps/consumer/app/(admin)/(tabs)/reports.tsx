import { useState } from "react";
import { ActivityIndicator, Image, Linking, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, Text, useScrollEnd } from "@rapidual/ui";
import { reportPhotoUrl, type ProblemReport } from "@/staff/data/reports";
import { useReports } from "@/staff/data/useReports";
import { useColors } from "@/staff/theme/tokens";

/** Admin: what customers reported, newest first. */
export default function Reports() {
  const colors = useColors();
  const scrollEnd = useScrollEnd();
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

        <View className="flex-row rounded-2xl bg-navy-600 p-1 mb-5" accessibilityRole="tablist">
          {[false, true].map((value) => (
            <Pressable
              key={String(value)}
              onPress={() => setResolved(value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: resolved === value }}
              accessibilityLabel={value ? "Resolved reports" : "Open reports"}
              testID={value ? "reports-resolved" : "reports-open"}
              className={`flex-1 items-center justify-center rounded-xl ${resolved === value ? "bg-primary" : ""}`}
              style={{ minHeight: 44 }}
            >
              <Text variant="label" style={{ color: resolved === value ? colors.onPrimary : colors.ink2 }}>{value ? "Resolved" : "Open"}</Text>
            </Pressable>
          ))}
        </View>

        {message ? <Text variant="body" className="text-danger mb-4" accessibilityRole="alert" testID="reports-message">{message}</Text> : null}

        {status === "loading" ? (
          <View className="items-center py-16" accessibilityLabel="Loading reports" testID="reports-loading"><ActivityIndicator color={colors.primary} /></View>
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
            <ReportCard key={report.id} report={report} busy={busyId === report.id} disabled={busyId !== null} onMove={() => void move(report.id)} />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ReportCard({ report, busy, disabled, onMove }: { report: ProblemReport; busy: boolean; disabled: boolean; onMove: () => void }) {
  const colors = useColors();
  const phone = report.customerPhone;
  return (
    <Card className="mb-4" testID={`report-${report.id}`}>
      <Text variant="heading">{report.issue}</Text>
      <Text variant="caption" className="mt-1">
        {[report.customerName, report.orderNumber ? `${report.storeOrder ? "Store order" : "Order"} ${report.orderNumber}` : null, momentLabel(report.createdAt)].filter(Boolean).join(" · ")}
      </Text>
      <Text variant="body" className="mt-3">{report.details ?? "No details added."}</Text>
      {report.photoPath ? <ReportPhoto path={report.photoPath} /> : null}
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
      <Button
        title={report.resolved ? "Reopen" : "Mark resolved"}
        variant={report.resolved ? "secondary" : "primary"}
        className="mt-3"
        loading={busy}
        disabled={disabled}
        onPress={onMove}
        testID={`report-move-${report.id}`}
      />
    </Card>
  );
}

/** Loads only when asked, so a long list doesn't sign a link for every photo. */
function ReportPhoto({ path }: { path: string }) {
  const colors = useColors();
  const [state, setState] = useState<"idle" | "loading" | "failed" | { url: string }>("idle");
  const open = async () => {
    setState("loading");
    const url = await reportPhotoUrl(path);
    setState(url ? { url } : "failed");
  };
  if (typeof state === "object") {
    return (
      <Image
        source={{ uri: state.url }}
        resizeMode="contain"
        accessibilityLabel="Photo the customer sent"
        testID="report-photo"
        onError={() => setState("failed")}
        className="w-full rounded-xl mt-3 bg-navy-600"
        style={{ height: 260 }}
      />
    );
  }
  return (
    <Pressable onPress={() => void open()} disabled={state === "loading"} accessibilityRole="button" testID="report-photo-open" style={{ minHeight: 44 }} className="flex-row items-center mt-2">
      <Ionicons name="image" size={18} color={colors.primary} />
      <Text variant="body" className="ml-2 text-primary">
        {state === "loading" ? "Loading photo…" : state === "failed" ? "Photo didn't load. Try again" : "See photo"}
      </Text>
    </Pressable>
  );
}
