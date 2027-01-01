import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { pacificDate } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, ListGroup, ListRow, Screen, Text, useTheme } from "@rapidual/ui";
import { DriverDocuments } from "@/components/driver/DriverDocuments";
import { LoadState } from "@/components/LoadState";
import { SupportCall } from "@/components/SupportCall";
import { useDriverApplication } from "@/hooks/useDriverApplication";
import { useGoBack } from "@/hooks/useGoBack";
import {
  addDocument, checkLink, DOCUMENTS, parseDay, phoneDigits, saveApplication, showDay, showPhone, submitApplication, typeDay, VEHICLES,
  type DocumentKind, type DriverApplication, type VehicleType,
} from "@/lib/driverApplication";
import { pickCustodyPhoto } from "@/lib/photos";
import { useRoles } from "@/store/roles";
import { useSession } from "@/store/session";
import { outcome } from "@/lib/haptics";

type Step = "you" | "vehicle" | "photos";
const STEPS: readonly { id: Step; title: string; why: string }[] = [
  { id: "you", title: "About you", why: "Use the name on your driver's license." },
  { id: "vehicle", title: "Your vehicle", why: "The one you'll drive for Rapidual." },
  { id: "photos", title: "Photos", why: "Only Rapidual's team can see these." },
];

/** Apply to drive. Every answer saves as they go, so they can stop and come back. */
export default function BecomeADriver() {
  const goBack = useGoBack("/(tabs)/profile");
  const { colors } = useTheme();
  const { status, application, open, load, retry } = useDriverApplication();
  const [editing, setEditing] = useState(false);
  const canEdit = !application || application.status === "draft" || application.status === "needs_changes";

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <View className="flex-row items-center pt-2 mb-4">
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
          <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>Drive with Rapidual</Text>
        </View>
        {status !== "ready" ? (
          <LoadState status={status} what="your application" testID="apply" onRetry={retry} />
        ) : application && !canEdit ? (
          <Outcome application={application} onRefresh={load} />
        ) : !application && !open ? (
          <EmptyState
            testID="apply-closed"
            icon={<Ionicons name="car-outline" size={36} color={colors.ink3} />}
            title="We aren't taking applications yet"
            body="Rapidual is getting its first routes ready in Orange County."
            action={{ label: "Back", onPress: goBack }}
          />
        ) : !application && !editing ? (
          <Intro onStart={() => setEditing(true)} />
        ) : (
          <Form application={application} onSaved={load} />
        )}
        <SupportCall lead="Questions?" testID="apply-call" />
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Intro({ onStart }: { onStart: () => void }) {
  const { colors } = useTheme();
  return (
    <View testID="apply-intro">
      <Text variant="body" className="mb-4">Pick up laundry and drop it off on one local route. Here's how it works.</Text>
      <ListGroup>
        {([["create-outline", "Apply", "Have your license, insurance, and registration with you."], ["shield-checkmark-outline", "We review it", "Checkr runs a background and driving record check."], ["car-outline", "Start driving", "Drive shows up in Account once you're approved."]] as const).map(([icon, title, detail]) => (
          <ListRow key={title} title={title} detail={detail} icon={<Ionicons name={icon} size={22} color={colors.primary} />} />
        ))}
      </ListGroup>
      <Button title="Start" className="mt-6" onPress={onStart} testID="apply-start" />
    </View>
  );
}

function Outcome({ application, onRefresh }: { application: DriverApplication; onRefresh: () => Promise<DriverApplication | null> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const refresh = useRoles((s) => s.refresh);
  const approved = application.status === "approved";
  // Approval changes their job on the server. Ask now, so Drive opens on the next tap.
  useEffect(() => { if (approved) void refresh(application.userId); }, [application.userId, approved, refresh]);
  if (approved) {
    return (
      <>
      <EmptyState
        testID="apply-approved"
        icon={<Ionicons name="checkmark-circle" size={48} color={colors.primary} />}
        title="You're approved to drive"
        body="Go online when you're ready. Dispatch sends your stops there."
        action={{ label: "Open Drive", onPress: () => router.replace("/(drive)/manifest"), testID: "apply-open-drive" }}
      />
      <DriverDocuments application={application} />
      </>
    );
  }
  if (application.status === "declined") {
    return (
      <EmptyState
        testID="apply-declined"
        title="We can't move forward right now"
        body={application.note ?? undefined}
        action={{ label: "Back to Account", onPress: () => router.replace("/(tabs)/profile") }}
      />
    );
  }
  if (application.backgroundCheck === "invited") return <StartCheck onRefresh={onRefresh} />;
  if (application.backgroundCheck === "suspended") {
    return (
      <EmptyState
        testID="apply-check-suspended"
        icon={<Ionicons name="mail-outline" size={40} color={colors.primary} />}
        title="Checkr needs something from you"
        body="Look for an email from Checkr and follow its steps. Your check moves again after that."
        action={{ label: "Done", onPress: () => router.replace("/(tabs)/profile") }}
      />
    );
  }
  const checking = application.backgroundCheck !== "not_started";
  return (
    <EmptyState
      testID="apply-submitted"
      icon={<Ionicons name="hourglass-outline" size={40} color={colors.primary} />}
      title={checking ? "Your background check is under way" : "We have your application"}
      body={checking ? "We'll send you a notification when it's done. There's nothing else to do." : "We'll look it over, then send you a link for your background check."}
      action={{ label: "Done", onPress: () => router.replace("/(tabs)/profile") }}
    />
  );
}

/** Their form is on Checkr's own page. Rapidual never sees what they type there. */
function StartCheck({ onRefresh }: { onRefresh: () => Promise<DriverApplication | null> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setBusy(true);
    setError(null);
    const answer = await checkLink();
    if (answer.ok && answer.url) {
      try {
        await WebBrowser.openBrowserAsync(answer.url);
      } catch {
        setError("Checkr's page didn't open. Use the link in Checkr's email.");
      }
    } else {
      setError(answer.ok ? "Open the email Checkr sent you to continue." : answer.message);
    }
    await onRefresh();
    setBusy(false);
  };
  return (
    <Card testID="apply-check">
      <Ionicons name="shield-checkmark-outline" size={36} color={colors.primary} />
      <Text variant="title2" accessibilityRole="header" className="mt-3">One more step</Text>
      <Text variant="body" className="mt-1">Checkr runs your background and driving record check. You'll need your license and Social Security number.</Text>
      <Text variant="subhead" className="mt-3">You enter those on Checkr's page. Rapidual only gets the result.</Text>
      {error ? <Text variant="body" className="text-danger mt-3" accessibilityRole="alert" testID="apply-check-error">{error}</Text> : null}
      <Button title="Continue to Checkr" className="mt-5" loading={busy} onPress={() => void open()} testID="apply-check-open" />
    </Card>
  );
}

function Form({ application, onSaved }: { application: DriverApplication | null; onSaved: () => Promise<DriverApplication | null> }) {
  const { colors } = useTheme();
  const fullName = useSession((s) => s.user?.user_metadata?.full_name as string | undefined);
  const [step, setStep] = useState<Step>("you");
  const [name, setName] = useState(application?.legalName || fullName || "");
  const [phone, setPhone] = useState(showPhone(application?.phone ?? ""));
  const [vehicle, setVehicle] = useState<VehicleType | null>(application?.vehicleType ?? null);
  const [make, setMake] = useState(application?.make ?? "");
  const [model, setModel] = useState(application?.model ?? "");
  const [year, setYear] = useState(application?.year ? String(application.year) : "");
  const [color, setColor] = useState(application?.color ?? "");
  const [plate, setPlate] = useState(application?.plate ?? "");
  const [license, setLicense] = useState(showDay(application?.licenseExpires ?? null));
  const [insurance, setInsurance] = useState(showDay(application?.insuranceExpires ?? null));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<"save" | DocumentKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const index = STEPS.findIndex((s) => s.id === step);
  const now = STEPS[index]!;

  const thisYear = Number(pacificDate().slice(0, 4));
  const date = (typed: string): string | undefined => {
    const day = parseDay(typed);
    if (!day) return "Use month, day, and year, like 3/9/2029";
    return day <= pacificDate() ? "This has expired. Renew it first." : undefined;
  };
  const wrong = {
    name: name.trim().length < 2 ? "Enter your full name" : undefined,
    phone: phoneDigits(phone) ? undefined : "Enter a 10-digit phone number",
    license: date(license),
    vehicle: vehicle ? undefined : "Choose one",
    make: make.trim() ? undefined : "Enter the make, like Honda",
    model: model.trim() ? undefined : "Enter the model, like CR-V",
    year: /^\d{4}$/.test(year) && Number(year) >= 1990 && Number(year) <= thisYear + 1 ? undefined : `Enter a year from 1990 to ${thisYear + 1}`,
    color: color.trim() ? undefined : "Enter the color",
    plate: /^[A-Z0-9]{2,8}$/.test(plate.toUpperCase().replace(/[^A-Z0-9]/g, "")) ? undefined : "Enter your plate number",
    insurance: date(insurance),
  };
  const show = (key: keyof typeof wrong) => (tried ? wrong[key] : undefined);
  const missingPhotos = DOCUMENTS.filter((d) => !application?.documents[d.kind]).length;

  const next = async () => {
    setTried(true);
    setError(null);
    const need: (keyof typeof wrong)[] = step === "you" ? ["name", "phone", "license"] : step === "vehicle" ? ["vehicle", "make", "model", "year", "color", "plate", "insurance"] : [];
    if (need.some((key) => wrong[key])) return;
    setBusy("save");
    const problem = step === "you"
      ? await saveApplication({ legalName: name.trim(), phone: phoneDigits(phone) ?? undefined, licenseExpires: parseDay(license) ?? undefined })
      : step === "vehicle"
        ? await saveApplication({ vehicleType: vehicle ?? undefined, make: make.trim(), model: model.trim(), year: Number(year), color: color.trim(), plate, insuranceExpires: parseDay(insurance) ?? undefined })
        : await submitApplication();
    outcome(problem);
    if (!problem) await onSaved();
    setBusy(null);
    setError(problem);
    if (problem) return;
    setTried(false);
    if (step === "you") setStep("vehicle");
    else if (step === "vehicle") setStep("photos");
  };

  const photo = async (kind: DocumentKind) => {
    setError(null);
    const uri = await pickCustodyPhoto();
    if (!uri) return;
    setBusy(kind);
    const problem = outcome(await addDocument(kind, uri));
    if (!problem) await onSaved();
    setBusy(null);
    setError(problem);
  };

  return (
    <View testID={`apply-step-${step}`}>
      {application?.status === "needs_changes" && application.note ? (
        <Card className="mb-4" testID="apply-note" accessibilityRole="alert">
          <Text variant="headline">Please fix this and send it again</Text>
          <Text variant="body" className="mt-1">{application.note}</Text>
        </Card>
      ) : null}

      <View className="flex-row mb-4" style={{ gap: 6 }} accessible accessibilityLabel={`Step ${index + 1} of ${STEPS.length}`}>
        {STEPS.map((s, i) => <View key={s.id} className={`flex-1 h-1.5 rounded-full ${i <= index ? "bg-primary" : "bg-surface-2"}`} />)}
      </View>
      <Text variant="title2" accessibilityRole="header">{now.title}</Text>
      <Text variant="subhead" className="mt-1 mb-5">{now.why}</Text>

      {step === "you" ? (
        <>
          <Input label="Full legal name" value={name} onChangeText={setName} error={show("name")} autoComplete="name" textContentType="name" autoCapitalize="words" testID="apply-name" />
          <Input label="Mobile phone" value={phone} onChangeText={setPhone} error={show("phone")} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" testID="apply-phone" />
          <Input label="License expires" value={license} onChangeText={(v) => setLicense(typeDay(v))} error={show("license")} placeholder="MM/DD/YYYY" keyboardType="number-pad" testID="apply-license" />
        </>
      ) : null}

      {step === "vehicle" ? (
        <>
          <Text variant="label" className="mb-2">Type</Text>
          <View className="flex-row flex-wrap mb-1" style={{ gap: 8 }} accessibilityRole="radiogroup">
            {VEHICLES.map((v) => {
              const selected = vehicle === v.id;
              return (
                <Pressable key={v.id} onPress={() => setVehicle(v.id)} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={v.label} testID={`apply-vehicle-${v.id}`} style={{ minHeight: 48 }} className={`rounded-2xl px-5 items-center justify-center ${selected ? "bg-primary" : "bg-surface border border-line"}`}>
                  <Text variant="headline" style={{ color: selected ? colors.onPrimary : colors.ink }}>{v.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text variant="footnote" className={show("vehicle") ? "text-danger mb-4" : "mb-4"}>{show("vehicle") ?? ""}</Text>
          <Input label="Make" value={make} onChangeText={setMake} error={show("make")} placeholder="Honda" autoCapitalize="words" testID="apply-make" />
          <Input label="Model" value={model} onChangeText={setModel} error={show("model")} placeholder="CR-V" autoCapitalize="words" testID="apply-model" />
          <Input label="Year" value={year} onChangeText={(v) => setYear(v.replace(/\D/g, "").slice(0, 4))} error={show("year")} keyboardType="number-pad" testID="apply-year" />
          <Input label="Color" value={color} onChangeText={setColor} error={show("color")} autoCapitalize="words" testID="apply-color" />
          <Input label="License plate" value={plate} onChangeText={setPlate} error={show("plate")} autoCapitalize="characters" autoCorrect={false} testID="apply-plate" />
          <Input label="Insurance expires" value={insurance} onChangeText={(v) => setInsurance(typeDay(v))} error={show("insurance")} placeholder="MM/DD/YYYY" keyboardType="number-pad" testID="apply-insurance" />
        </>
      ) : null}

      {step === "photos" ? (
        <ListGroup testID="apply-photos">
          {DOCUMENTS.map((d) => {
            const done = Boolean(application?.documents[d.kind]);
            return (
              <ListRow
                key={d.kind}
                testID={`apply-doc-${d.kind}`}
                title={d.title}
                detail={busy === d.kind ? "Uploading…" : done ? "Added. Tap to replace it." : d.detail}
                label={`${d.title}, ${busy === d.kind ? "uploading" : done ? "added" : "needed"}`}
                icon={<Ionicons name={done ? "checkmark-circle" : "camera-outline"} size={24} color={done ? colors.primary : colors.ink2} />}
                trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
                onPress={busy ? undefined : () => void photo(d.kind)}
              />
            );
          })}
        </ListGroup>
      ) : null}

      {error ? <Text variant="body" className="text-danger mt-4" accessibilityRole="alert" testID="apply-error">{error}</Text> : null}
      <Button
        className="mt-6"
        testID="apply-next"
        title={step !== "photos" ? "Continue" : missingPhotos > 0 ? `${missingPhotos} ${missingPhotos === 1 ? "photo" : "photos"} to go` : "Send application"}
        loading={busy === "save"}
        disabled={busy !== null || (step === "photos" && missingPhotos > 0)}
        onPress={() => void next()}
      />
      {index > 0 ? <Button title="Go back a step" variant="ghost" size="md" className="mt-1" disabled={busy !== null} onPress={() => { setTried(false); setError(null); setStep(STEPS[index - 1]!.id); }} testID="apply-previous" /> : null}
    </View>
  );
}
