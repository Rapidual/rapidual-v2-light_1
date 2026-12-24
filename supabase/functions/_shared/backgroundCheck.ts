/**
 * Background checks for driver applications. This is the shape a provider has to
 * fit, and a stand-in that never runs one. No provider is connected, no function
 * calls this yet, and nothing here can approve a driver.
 *
 * To connect one: write a BackgroundCheckProvider for it, return it from
 * backgroundCheckProvider() when its secret is set, and have its signed webhook
 * write driver_applications.background_check with the service role. The provider
 * collects the Social Security number and consent on its own page. Rapidual never
 * asks for either, and never stores them.
 */
export type BackgroundCheckStatus = "not_started" | "pending" | "clear" | "review";

export interface BackgroundCheckApplicant {
  /** Ours, so the result can be matched. Nothing else identifies them in our logs. */
  applicationId: string;
  legalName: string;
  phone: string;
}

export interface BackgroundCheckProvider {
  /** Stored as driver_applications.background_provider. */
  readonly name: string;
  readonly connected: boolean;
  /** Starts a check, or says why it can't. The applicant finishes on the provider's own page. */
  start(applicant: BackgroundCheckApplicant): Promise<{ ok: true; reference: string; applicantUrl: string } | { ok: false; reason: string }>;
  /** A provider's report in our words. "review" always means a person decides. */
  statusFrom(report: unknown): BackgroundCheckStatus;
}

/** Says it isn't connected, every time. It never answers "clear". */
export const notConnected: BackgroundCheckProvider = {
  name: "none",
  connected: false,
  start: () => Promise.resolve({ ok: false, reason: "No background check provider is connected. An admin confirms the check by hand." }),
  statusFrom: () => "not_started",
};

export const backgroundCheckProvider = (): BackgroundCheckProvider => notConnected;
