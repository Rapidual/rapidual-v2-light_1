/**
 * Redact secrets and card numbers before they are written to a log.
 * The edge bundle and Vitest both load this file. No Node or Deno imports.
 */

const SECRET_PREFIX = /(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+/gi;
const WEBHOOK_SECRET = /whsec_[A-Za-z0-9]+/gi;
const CLIENT_SECRET = /pi_[A-Za-z0-9]+_secret_[A-Za-z0-9]+/gi;
const PAN = /[0-9]{13,19}/g;

/** Truncate after redaction. A log row is not a place for a payload. */
export function redactSensitiveText(value: string, max = 500): string {
  return value
    .replace(SECRET_PREFIX, "[redacted]")
    .replace(WEBHOOK_SECRET, "[redacted]")
    .replace(CLIENT_SECRET, "[redacted]")
    .replace(PAN, "[redacted]")
    .slice(0, max);
}
