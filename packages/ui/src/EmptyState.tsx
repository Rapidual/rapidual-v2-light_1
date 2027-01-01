import type { ReactNode } from "react";
import { View } from "react-native";
import { Button } from "./Button";
import { Text } from "./Text";

interface StateAction { label: string; onPress: () => void; loading?: boolean; testID?: string }

/**
 * What a screen says when it has nothing to show: what happened, then what to do
 * next. The action is required, so a screen can't end without a way forward.
 */
export function EmptyState({
  icon, title, body, action, secondary, tone = "neutral", testID, className = "",
}: {
  icon?: ReactNode;
  title: string;
  body?: string;
  action: StateAction;
  secondary?: StateAction;
  /** "problem" when something went wrong, so VoiceOver says it right away. */
  tone?: "neutral" | "problem";
  testID?: string;
  className?: string;
}) {
  return (
    <View
      testID={testID}
      accessibilityRole={tone === "problem" ? "alert" : undefined}
      className={`rounded-2xl bg-surface border border-line p-5 items-center ${className}`}
    >
      {icon ? <View className="mb-3" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{icon}</View> : null}
      <Text variant="headline" accessibilityRole="header" className="text-center">{title}</Text>
      {body ? <Text variant="subhead" className="mt-1 text-center">{body}</Text> : null}
      <Button title={action.label} className="mt-5 self-stretch" loading={action.loading} onPress={action.onPress} testID={action.testID} />
      {secondary ? <Button title={secondary.label} variant="ghost" size="md" className="mt-1 self-stretch" loading={secondary.loading} onPress={secondary.onPress} testID={secondary.testID} /> : null}
    </View>
  );
}
