export { MILESTONES, CHANNELS, DEFAULT_PREFERENCES } from "./types.ts";
export type {
  Channel,
  ChannelPreferences,
  DispatchDecision,
  FailureClass,
  Milestone,
  MilestoneFacts,
  OutboxRow,
  OutboxStatus,
  ProviderFailure,
  ProviderResult,
  ProviderSuccess,
  RenderedMessage,
  Urgency,
} from "./types.ts";
export { MILESTONE_REGISTRY, isInFlight, isMilestone, milestoneSpec } from "./milestones.ts";
export { idempotencyKey, parseIdempotencyKey } from "./idempotency.ts";
export {
  COMMS_TIMEZONE,
  SEND_WINDOW_END_HOUR,
  SEND_WINDOW_START_HOUR,
  isQuietHours,
  nextAllowedAt,
  nextSendWindowStart,
} from "./quietHours.ts";
export { channelEnabled, decideDispatch } from "./policy.ts";
export { renderAllChannels, renderMilestone } from "./templates.ts";
export { supportContactLine, supportContactShort } from "./supportLine.ts";
export {
  BACKOFF_BASE_MS,
  BACKOFF_CAP_MS,
  MAX_ATTEMPTS,
  backoffMs,
  classifyFailure,
  deactivatesApnsToken,
  nextRetryAt,
  shouldDeadLetter,
} from "./retry.ts";
export { dispatchOutboxRow } from "./dispatch.ts";
export type { DispatchContact, DispatchOutcome } from "./dispatch.ts";
export { adaptersFromEnv, commsEngineEnabled, envFlag } from "./engine.ts";
export { createDryRunAdapters } from "./adapters/dryRun.ts";
export {
  APNS_PRODUCTION_HOST,
  APNS_SANDBOX_HOST,
  buildApnsPayload,
  buildApnsRequest,
  createApnsAdapter,
  credentialsFromEnv,
  readApnsFailure,
  signApnsJwt,
} from "./adapters/apns.ts";
export { createTwilioAdapter, readTwilioFailure, twilioCredentialsFromEnv, twilioMessagesUrl } from "./adapters/twilio.ts";
export { RESEND_URL, buildResendBody, createResendAdapter, readResendFailure, resendCredentialsFromEnv } from "./adapters/resend.ts";
export type { ChannelAdapters, EmailAdapter, PushAdapter, SmsAdapter } from "./adapters/types.ts";
export {
  formParams,
  parseResendReceipt,
  parseTwilioReceipt,
  verifyResendSignature,
  verifyTwilioSignature,
} from "./webhook.ts";
export type { DeliveryEventType, NormalizedReceipt } from "./webhook.ts";
