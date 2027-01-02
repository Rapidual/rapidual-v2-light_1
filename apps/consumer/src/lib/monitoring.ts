import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";
import type { Breadcrumb, ErrorEvent, ReactNativeOptions } from "@sentry/react-native";
import { noteError } from "@/feedback/trail";
import { initSentry, scrubBreadcrumb, scrubSentryEvent, sentryRelease, withoutReplay } from "@rapidual/utils";

type SentryNative = {
  init: (options: ReactNativeOptions) => void;
  captureException: (error: unknown) => void;
};

/**
 * The phone's own code would note every web address the app asks for and every screen that opens, and send those with a crash
 * without asking us first. Both are off. The library passes these through to it, though its own types leave them out.
 */
const QUIET_PHONE = { enableNetworkBreadcrumbs: false, enableAutoBreadcrumbTracking: false };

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
 * Crash reporting, on only when a DSN is set as the app is built. SENTRY_DSN works too: app.config.ts copies it over.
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
          attachScreenshot: false,
          attachViewHierarchy: false,
          ...QUIET_PHONE,
          integrations: withoutReplay,
          beforeBreadcrumb: (crumb: Breadcrumb) => scrubBreadcrumb(crumb),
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
