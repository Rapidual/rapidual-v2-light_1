import { Component, type ErrorInfo, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

type Tone = "light" | "dark";

const PALETTE: Record<Tone, { background: string; ink: string; muted: string; accent: string; onAccent: string }> = {
  light: { background: "#F7F7F5", ink: "#17181C", muted: "#5E6470", accent: "#FF6B2C", onAccent: "#FFFFFF" },
  dark: { background: "#0A1124", ink: "#EAF0FF", muted: "#9AA7C7", accent: "#FF6B2C", onAccent: "#FFFFFF" },
};

const TITLE = "Something went wrong";
const BODY = "An unexpected error stopped this screen. Try again. If it keeps happening, close the app and open it again.";

/** Friendly crash screen. The raw error is not shown — it can contain PII. */
export function ErrorFallbackScreen({ tone = "light", onRetry }: { tone?: Tone; onRetry: () => void }) {
  const colors = PALETTE[tone];
  return (
    <View testID="error-fallback" style={{ flex: 1, backgroundColor: colors.background, justifyContent: "center", padding: 28 }}>
      <Text accessibilityRole="header" accessibilityLabel={TITLE} style={{ color: colors.ink, fontSize: 28, fontWeight: "700" }}>
        {TITLE}
      </Text>
      <Text accessibilityLabel={BODY} style={{ color: colors.muted, fontSize: 16, lineHeight: 24, marginTop: 12 }}>
        {BODY}
      </Text>
      <Pressable
        testID="error-fallback-retry"
        accessibilityRole="button"
        accessibilityLabel="Try again"
        onPress={onRetry}
        style={{ marginTop: 28, backgroundColor: colors.accent, borderRadius: 999, paddingVertical: 16, alignItems: "center" }}
      >
        <Text style={{ color: colors.onAccent, fontSize: 16, fontWeight: "700" }}>Try again</Text>
      </Pressable>
    </View>
  );
}

type BoundaryProps = {
  children: ReactNode;
  tone?: Tone;
  onError?: (error: Error) => void;
};

type BoundaryState = { error: Error | null };

/** Catches render errors in the root tree and shows {@link ErrorFallbackScreen}. */
export class AppErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    this.props.onError?.(error);
  }

  private retry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (this.state.error) {
      return <ErrorFallbackScreen tone={this.props.tone} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}
