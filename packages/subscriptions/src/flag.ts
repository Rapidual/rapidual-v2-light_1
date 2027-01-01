/** Feature flag `recurring_subscriptions`. Missing or malformed values stay off. */
export function recurringSubscriptionsEnabled(value: unknown): boolean {
  if (value === true || value === "true" || value === "t") return true;
  if (value && typeof value === "object" && "enabled" in value) {
    return (value as { enabled?: unknown }).enabled === true;
  }
  return false;
}
