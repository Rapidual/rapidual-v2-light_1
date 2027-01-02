import type { ComponentProps, ReactNode } from "react";
import { useCallback } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { LEGAL_LINKS, SUPPORT_EMAIL, SUPPORT_MAIL_URL, SUPPORT_PHONE } from "@rapidual/shared";
import { Button, Card, ListGroup, ListRow, Screen, Text, useLargeText, useTheme } from "@rapidual/ui";
import { callSupport, emailSupport, openPage } from "@/lib/reach";
import { ModeSwitch } from "@/components/ModeSwitch";
import { openFeedback, useFeedbackOn } from "@/feedback/FeedbackHost";
import { signOut } from "@/lib/auth";
import type { Mode } from "@/lib/modes";
import { useRoles } from "@/store/roles";
import { useSession } from "@/store/session";

export interface AccountRow {
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  href: Href;
  testID?: string;
  /** Runs before the screen opens. */
  before?: () => void;
}

/** Everyone has these, in every mode. */
const COMMON: readonly AccountRow[] = [
  { icon: "notifications", label: "Notifications", href: "/notifications" },
  ...(__DEV__ ? [{ icon: "color-palette", label: "Parts (development only)", href: "/gallery" } as const] : []),
];

/** Account, the same in every mode. A mode adds its own rows above the common ones. */
export function AccountScreen({ mode, rows = [], badge, children, footer }: { mode: Mode; rows?: readonly AccountRow[]; badge?: ReactNode; children?: ReactNode; footer?: string }) {
  const router = useRouter();
  const { colors } = useTheme();
  const large = useLargeText();
  const feedback = useFeedbackOn();
  const user = useSession((s) => s.user);
  const userId = user?.id;
  const refresh = useRoles((s) => s.refresh);
  const name = (user?.user_metadata?.full_name as string | undefined) ?? user?.email ?? "Your account";

  // A job added or taken away since launch shows here right away.
  useFocusEffect(useCallback(() => { if (userId) void refresh(userId); }, [refresh, userId]));

  return (
    <Screen scroll>
      <View testID="account-screen">
        <Text variant="title" accessibilityRole="header" className="pt-2 mb-5">Account</Text>
        <Card elevated className={large ? "" : "flex-row items-center"}>
          <View className="w-14 h-14 rounded-full bg-primary-soft items-center justify-center" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text variant="title2" className="text-primary" maxFontSizeMultiplier={1.3}>{name.charAt(0).toUpperCase()}</Text>
          </View>
          <View className={large ? "mt-3" : "flex-1 ml-4"}>
            <Text variant="heading">{name}</Text>
            {user?.email && user.email !== name ? <Text variant="footnote" className="mt-0.5">{user.email}</Text> : null}
          </View>
          {badge}
        </Card>

        <View className="mt-3"><ModeSwitch current={mode} /></View>
        {children}

        <ListGroup className="mt-3">
          {[...rows, ...COMMON].map((row) => (
            <ListRow
              key={row.label}
              testID={row.testID}
              title={row.label}
              icon={<Ionicons name={row.icon} size={20} color={colors.ink2} />}
              trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
              onPress={() => {
                row.before?.();
                router.push(row.href);
              }}
            />
          ))}
          {feedback ? (
            <ListRow
              testID="account-feedback"
              title="Send feedback"
              icon={<Ionicons name="chatbubble-ellipses" size={20} color={colors.ink2} />}
              trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
              onPress={openFeedback}
            />
          ) : null}
          <ListRow
            testID="account-support"
            role="link"
            title="Call support"
            value={SUPPORT_PHONE}
            icon={<Ionicons name="call" size={20} color={colors.ink2} />}
            onPress={callSupport}
          />
          <ListRow
            testID="account-email"
            role="link"
            title="Email us"
            value={SUPPORT_EMAIL}
            icon={<Ionicons name="mail" size={20} color={colors.ink2} />}
            onPress={emailSupport}
          />
        </ListGroup>

        <ListGroup className="mt-3">
          {LEGAL_LINKS.map((link) => (
            <ListRow
              key={link.id}
              testID={`account-${link.id}-page`}
              role="link"
              title={link.label}
              icon={<Ionicons name={link.id === "support" ? "help-circle" : "document-text"} size={20} color={colors.ink2} />}
              trailing={<Ionicons name="open-outline" size={18} color={colors.ink3} />}
              onPress={() => openPage(link.url)}
            />
          ))}
        </ListGroup>

        <Button title="Sign out" variant="secondary" className="mt-6" testID="account-sign-out" onPress={() => void signOut()} />
        {/* Apple wants this easy to find. Quiet, but one tap from Account. */}
        <Button title="Delete account" variant="ghost" className="mt-2" testID="account-delete" onPress={() => router.push("/delete-account")} />
        {footer ? <Text variant="footnote" className="text-center mt-3">{footer}</Text> : null}
      </View>
    </Screen>
  );
}
