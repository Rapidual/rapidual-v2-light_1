import { scrubSentryEvent, shouldInitSentry } from "../../../packages/utils/src/monitoring.ts";

/**
 * Error reporting for edge functions. Complete no-op unless SENTRY_DSN_FUNCTIONS
 * is set: the Deno SDK is not imported, initialized, or contacted.
 * Failures inside this helper never change the caller's response.
 */

type SentrySdk = {
  init: (options: {
    dsn: string;
    integrations: [];
    tracesSampleRate: number;
    sendDefaultPii: boolean;
    beforeSend: (event: unknown) => unknown;
  }) => void;
  captureException: (error: unknown, hint?: { tags?: Record<string, string> }) => void;
  flush: (timeout?: number) => PromiseLike<boolean>;
};

let loaded: Promise<SentrySdk | null> | null = null;

function load(dsn: string): Promise<SentrySdk | null> {
  if (loaded) return loaded;
  loaded = import("npm:@sentry/deno@10.78.0")
    .then((mod: SentrySdk & { default?: SentrySdk }) => {
      const sdk = typeof mod.init === "function" ? mod : mod.default;
      if (!sdk?.init) return null;
      sdk.init({
        dsn,
        integrations: [],
        tracesSampleRate: 0,
        sendDefaultPii: false,
        beforeSend(event: unknown) {
          return scrubSentryEvent(event);
        },
      });
      return sdk;
    })
    .catch(() => {
      loaded = null;
      return null;
    });
  return loaded;
}

export async function captureFunctionError(error: unknown, functionName: string): Promise<void> {
  const dsn = Deno.env.get("SENTRY_DSN_FUNCTIONS");
  if (!shouldInitSentry(dsn)) return;
  try {
    const sdk = await load(dsn.trim());
    if (!sdk) return;
    sdk.captureException(error, { tags: { function: functionName } });
    await sdk.flush(2000);
  } catch {
    // Reporting must not change the function's status or body.
  }
}
