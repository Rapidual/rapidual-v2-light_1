import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";
import type { ErrorEvent, ReactNativeOptions } from "@sentry/react-native";
import { noteError } from "@/feedback/trail";
import { initSentry, scrubSentryEvent, sentryRelease, withoutReplay } from "@rapidual/utils";

type SentryNative = {
  init: (options: ReactNativeOptions) => void;
  captureException: (error: unknown) => void;
};

let capture: ((error: unknown) => void) | null = null;

function runtimeRelease() {
  const appId =
    Platform.OS === "android"
      ? Constants.expoConfig?.android?.package
      : (Constants.expoConfig?.ios?.bundleIdentifier ?? Constants.expoConfig?.android?.package);
  const extra = Constants.expoConfig?.extra as { sentryEnvironment?: string } | undefined;
  return sentryRelease({
    appId,
    version: Constants.nativeAppVersion ?? Constants.expoConfig?.version,
    build: Constants.nativeBuildVersion,
    environment: extra?.sentryEnvironment,
  });
}

/**
 * Crash reporting, on only when EXPO_PUBLIC_SENTRY_DSN is set.
 * Expo Go has no native SDK, so init is skipped there too.
 */
export function initMonitoring(): void {
  if (capture) return;
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return;
  try {
    const ids = runtimeRelease();
    initSentry({
      dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
      environment: ids.environment,
      release: ids.release,
      dist: ids.dist,
      start: (options) => {
        // Loaded only after a DSN is present, so a missing SDK cannot boot-crash. The check is spelled out here too,
        // because then a build with no DSN leaves the whole library out of its JavaScript: a sixth of it.
        const Sentry = process.env.EXPO_PUBLIC_SENTRY_DSN ? (require("@sentry/react-native") as SentryNative) : null;
        if (!Sentry) return;
        Sentry.init({
          dsn: options.dsn,
          environment: options.environment,
          release: options.release,
          dist: options.dist,
          sendDefaultPii: false,
          tracesSampleRate: 0,
          replaysSessionSampleRate: 0,
          replaysOnErrorSampleRate: 0,
          integrations: withoutReplay,
          beforeSend(event: ErrorEvent) {
            return scrubSentryEvent(event) as ErrorEvent;
          },
        });
        capture = (error) => {
          Sentry.captureException(error);
        };
      },
    });
  } catch {
    capture = null;
  }
}

export function reportClientError(error: unknown): void {
  noteError(error);
  if (!capture) return;
  try {
    capture(error);
  } catch {
    // The fallback screen must still render.
  }
}
