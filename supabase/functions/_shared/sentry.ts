import { scrubSentryEvent, shouldInitSentry } from "../../../packages/utils/src/monitoring.ts";

/**
 * Error reporting for edge functions. Complete no-op unless SENTRY_DSN_FUNCTIONS
 * is set: the Deno SDK is not imported, initialized, or contacted.
 * Failures inside this helper never change the caller's response.
 *
 * Events go through scrubSentryEvent, which strips emails, phone numbers,
 * street addresses, lat/lng, Stripe ids (pi_, pm_, cus_, seti_, ch_, evt_, …),
 * client secrets (*_secret_*), and the stripe-signature, x-push-secret,
 * authorization, and api key headers.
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

/** Redact the exception itself, before the SDK copies it into an event. */
function scrubCapturedError(error: unknown): unknown {
  if (error instanceof Error) {
    const scrubbed = scrubSentryEvent({ message: error.message, stack: error.stack, name: error.name });
    const cleaned = new Error(typeof scrubbed.message === "string" ? scrubbed.message : "Error");
    cleaned.name = error.name;
    if (typeof scrubbed.stack === "string") cleaned.stack = scrubbed.stack;
    return cleaned;
  }
  return scrubSentryEvent(error);
}

export async function captureFunctionError(error: unknown, functionName: string): Promise<void> {
  try {
    const dsn = Deno.env.get("SENTRY_DSN_FUNCTIONS");
    if (!shouldInitSentry(dsn)) return;
    const sdk = await load(dsn.trim());
    if (!sdk) return;
    sdk.captureException(scrubCapturedError(error), { tags: { function: functionName } });
    await sdk.flush(2000);
  } catch {
    // Reporting must not change the function's status or body.
  }
}
