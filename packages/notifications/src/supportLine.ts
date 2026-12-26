import { SUPPORT_EMAIL, SUPPORT_HOURS, SUPPORT_PHONE } from "@rapidual/shared";

/** Customer-facing support line. Phone and email come only from @rapidual/shared. */
export function supportContactLine(): string {
  return `Questions? Call ${SUPPORT_PHONE} (${SUPPORT_HOURS}) or email ${SUPPORT_EMAIL}.`;
}

export function supportContactShort(): string {
  return `Need help? ${SUPPORT_PHONE}`;
}
