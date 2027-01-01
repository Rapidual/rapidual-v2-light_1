import { dryRunId, type ChannelAdapters } from "./types.ts";

/** Safe adapters for tests and for a process with no provider keys. */
export function createDryRunAdapters(): ChannelAdapters {
  return {
    push: {
      channel: "push",
      async send(input) {
        return { ok: true, dryRun: true, providerMessageId: dryRunId("push", input.idempotencyKey) };
      },
    },
    sms: {
      channel: "sms",
      async send(input) {
        return { ok: true, dryRun: true, providerMessageId: dryRunId("sms", input.idempotencyKey) };
      },
    },
    email: {
      channel: "email",
      async send(input) {
        return { ok: true, dryRun: true, providerMessageId: dryRunId("email", input.idempotencyKey) };
      },
    },
  };
}
