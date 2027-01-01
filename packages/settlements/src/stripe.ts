import type { ConnectAccount, PayeeKind } from "./types.ts";

export interface StripeAccountSnapshot {
  id: string;
  charges_enabled?: boolean | null;
  payouts_enabled?: boolean | null;
  details_submitted?: boolean | null;
}

export interface StripeTransferRequest {
  amountCents: number;
  destination: string;
  transferGroup: string;
  idempotencyKey: string;
  description: string;
}

export interface StripePayoutRequest {
  amountCents: number;
  destinationAccount: string;
  idempotencyKey: string;
  method: "standard" | "instant";
}

export interface StripeCallResult {
  ok: boolean;
  id: string | null;
  dryRun: boolean;
  refused: boolean;
  message: string | null;
}

export interface StripeConnectPort {
  createExpressAccount(input: { payeeKind: PayeeKind; payeeId: string; email?: string }): Promise<StripeAccountSnapshot>;
  createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string }): Promise<{ url: string }>;
  retrieveAccount(accountId: string): Promise<StripeAccountSnapshot>;
  createTransfer(input: StripeTransferRequest): Promise<StripeCallResult>;
  createPayout(input: StripePayoutRequest): Promise<StripeCallResult>;
}

export function accountReadiness(account: StripeAccountSnapshot): {
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  ready: boolean;
} {
  const chargesEnabled = account.charges_enabled === true;
  const payoutsEnabled = account.payouts_enabled === true;
  return { chargesEnabled, payoutsEnabled, ready: chargesEnabled && payoutsEnabled };
}

export function toConnectAccount(
  payeeKind: PayeeKind,
  payeeId: string,
  snapshot: StripeAccountSnapshot,
): ConnectAccount {
  const ready = accountReadiness(snapshot);
  return {
    payeeKind,
    payeeId,
    stripeAccountId: snapshot.id,
    chargesEnabled: ready.chargesEnabled,
    payoutsEnabled: ready.payoutsEnabled,
    detailsSubmitted: snapshot.details_submitted === true,
  };
}

export type StripeWebhookKind =
  | "account.updated"
  | "transfer.created"
  | "payout.paid"
  | "payout.failed"
  | "charge.refunded"
  | "charge.dispute.created"
  | "charge.dispute.closed"
  | "ignored";

export interface StripeWebhookEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export interface HandledWebhook {
  kind: StripeWebhookKind;
  eventId: string;
  accountId: string | null;
  objectId: string | null;
  amountCents: number | null;
  chargesEnabled: boolean | null;
  payoutsEnabled: boolean | null;
}

const HANDLED = new Set<string>([
  "account.updated",
  "transfer.created",
  "payout.paid",
  "payout.failed",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
]);

export function handleStripeWebhook(event: StripeWebhookEvent): HandledWebhook {
  const object = event.data.object ?? {};
  const kind = HANDLED.has(event.type) ? event.type as StripeWebhookKind : "ignored";
  const amount = object.amount;
  return {
    kind,
    eventId: event.id,
    accountId: typeof object.account === "string" ? object.account : typeof object.id === "string" && event.type === "account.updated" ? object.id : null,
    objectId: typeof object.id === "string" ? object.id : null,
    amountCents: typeof amount === "number" && Number.isInteger(amount) ? amount : null,
    chargesEnabled: typeof object.charges_enabled === "boolean" ? object.charges_enabled : null,
    payoutsEnabled: typeof object.payouts_enabled === "boolean" ? object.payouts_enabled : null,
  };
}

/** In-memory Stripe stand-in. Records every call and never talks to the network. */
export class DryRunStripe implements StripeConnectPort {
  readonly calls: Array<{ method: string; idempotencyKey?: string; payload: unknown }> = [];
  private readonly accounts = new Map<string, StripeAccountSnapshot>();
  private seq = 0;

  seed(account: StripeAccountSnapshot): void {
    this.accounts.set(account.id, account);
  }

  async createExpressAccount(input: { payeeKind: PayeeKind; payeeId: string; email?: string }): Promise<StripeAccountSnapshot> {
    const id = `acct_dry_${input.payeeKind}_${input.payeeId}`;
    const snapshot: StripeAccountSnapshot = {
      id,
      charges_enabled: false,
      payouts_enabled: false,
      details_submitted: false,
    };
    this.accounts.set(id, snapshot);
    this.calls.push({ method: "accounts.create", payload: input });
    return snapshot;
  }

  async createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string }): Promise<{ url: string }> {
    this.calls.push({ method: "accountLinks.create", payload: input });
    return { url: `https://connect.stripe.test/setup/${input.accountId}` };
  }

  async retrieveAccount(accountId: string): Promise<StripeAccountSnapshot> {
    const found = this.accounts.get(accountId);
    if (!found) throw new Error(`unknown dry-run account ${accountId}`);
    this.calls.push({ method: "accounts.retrieve", payload: { accountId } });
    return found;
  }

  async createTransfer(input: StripeTransferRequest): Promise<StripeCallResult> {
    const prior = this.calls.find((call) => call.method === "transfers.create" && call.idempotencyKey === input.idempotencyKey);
    if (prior) {
      return { ok: true, id: `tr_dry_${input.idempotencyKey}`, dryRun: true, refused: false, message: null };
    }
    this.calls.push({ method: "transfers.create", idempotencyKey: input.idempotencyKey, payload: input });
    this.seq += 1;
    return { ok: true, id: `tr_dry_${this.seq}`, dryRun: true, refused: false, message: null };
  }

  async createPayout(input: StripePayoutRequest): Promise<StripeCallResult> {
    const prior = this.calls.find((call) => call.method === "payouts.create" && call.idempotencyKey === input.idempotencyKey);
    if (prior) {
      return { ok: true, id: `po_dry_${input.idempotencyKey}`, dryRun: true, refused: false, message: null };
    }
    this.calls.push({ method: "payouts.create", idempotencyKey: input.idempotencyKey, payload: input });
    this.seq += 1;
    return { ok: true, id: `po_dry_${this.seq}`, dryRun: true, refused: false, message: null };
  }
}

export interface LiveStripeOptions {
  secretKey: string;
  fetchImpl?: typeof fetch;
  apiBase?: string;
}

/**
 * Typed Stripe Connect Express client. The secret is read by the caller from
 * the environment and passed in. This module never stores a default key.
 */
export class LiveStripe implements StripeConnectPort {
  private readonly secretKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBase: string;

  constructor(options: LiveStripeOptions) {
    if (!options.secretKey) throw new Error("STRIPE_SECRET_KEY is required for live Stripe calls");
    this.secretKey = options.secretKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.apiBase = options.apiBase ?? "https://api.stripe.com";
  }

  async createExpressAccount(input: { payeeKind: PayeeKind; payeeId: string; email?: string }): Promise<StripeAccountSnapshot> {
    const body = new URLSearchParams();
    body.set("type", "express");
    body.set("country", "US");
    body.set("capabilities[transfers][requested]", "true");
    body.set(`metadata[rapidual_${input.payeeKind}]`, input.payeeId);
    if (input.email) body.set("email", input.email);
    if (input.payeeKind === "driver") body.set("business_type", "individual");
    return snapshotFrom(await this.post("/v1/accounts", body, `connect-account:${input.payeeKind}:${input.payeeId}`));
  }

  async createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string }): Promise<{ url: string }> {
    const body = new URLSearchParams();
    body.set("account", input.accountId);
    body.set("type", "account_onboarding");
    body.set("refresh_url", input.refreshUrl);
    body.set("return_url", input.returnUrl);
    const result = await this.post("/v1/account_links", body, `onboard:${input.accountId}:${input.returnUrl}`);
    return { url: String(result.url ?? "") };
  }

  async retrieveAccount(accountId: string): Promise<StripeAccountSnapshot> {
    return snapshotFrom(await this.get(`/v1/accounts/${accountId}`));
  }

  async createTransfer(input: StripeTransferRequest): Promise<StripeCallResult> {
    try {
      const body = new URLSearchParams();
      body.set("amount", String(input.amountCents));
      body.set("currency", "usd");
      body.set("destination", input.destination);
      body.set("transfer_group", input.transferGroup);
      body.set("description", input.description);
      const result = await this.post("/v1/transfers", body, input.idempotencyKey);
      return { ok: true, id: String(result.id ?? ""), dryRun: false, refused: false, message: null };
    } catch (error) {
      return refuse(error);
    }
  }

  async createPayout(input: StripePayoutRequest): Promise<StripeCallResult> {
    try {
      const body = new URLSearchParams();
      body.set("amount", String(input.amountCents));
      body.set("currency", "usd");
      body.set("method", input.method);
      const result = await this.post("/v1/payouts", body, input.idempotencyKey, input.destinationAccount);
      return { ok: true, id: String(result.id ?? ""), dryRun: false, refused: false, message: null };
    } catch (error) {
      return refuse(error);
    }
  }

  private async get(path: string): Promise<Record<string, unknown>> {
    const response = await this.fetchImpl(`${this.apiBase}${path}`, {
      headers: { Authorization: `Bearer ${this.secretKey}` },
    });
    return readStripe(response);
  }

  private async post(
    path: string,
    body: URLSearchParams,
    idempotencyKey: string,
    stripeAccount?: string,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": idempotencyKey,
    };
    if (stripeAccount) headers["Stripe-Account"] = stripeAccount;
    const response = await this.fetchImpl(`${this.apiBase}${path}`, { method: "POST", headers, body });
    return readStripe(response);
  }
}

function snapshotFrom(row: Record<string, unknown>): StripeAccountSnapshot {
  return {
    id: String(row.id ?? ""),
    charges_enabled: row.charges_enabled === true,
    payouts_enabled: row.payouts_enabled === true,
    details_submitted: row.details_submitted === true,
  };
}

async function readStripe(response: Response): Promise<Record<string, unknown>> {
  const json = await response.json() as Record<string, unknown>;
  if (!response.ok) {
    const error = json.error as { message?: string; type?: string } | undefined;
    const wrapped = new Error(error?.message ?? `Stripe HTTP ${response.status}`) as Error & { type?: string; status?: number };
    wrapped.type = error?.type;
    wrapped.status = response.status;
    throw wrapped;
  }
  return json;
}

function refuse(error: unknown): StripeCallResult {
  const failed = error as { type?: string; message?: string };
  const refused = failed.type === "invalid_request_error" || failed.type === "StripeInvalidRequestError";
  return { ok: false, id: null, dryRun: false, refused, message: failed.message ?? "Stripe refused it" };
}

export function stripeFromEnv(env: { get(name: string): string | undefined }, dryRun: boolean): StripeConnectPort {
  if (dryRun) return new DryRunStripe();
  const key = env.get("STRIPE_SECRET_KEY") ?? "";
  if (!key.startsWith("sk_")) return new DryRunStripe();
  return new LiveStripe({ secretKey: key });
}

export async function executeBatchTransfers(
  stripe: StripeConnectPort,
  items: Array<{ payeeKind: PayeeKind; payeeId: string; amountCents: number; stripeAccountId: string | null }>,
  batchKey: string,
): Promise<Array<StripeCallResult & { payeeId: string }>> {
  const results: Array<StripeCallResult & { payeeId: string }> = [];
  for (const item of items) {
    if (!item.stripeAccountId) {
      results.push({ payeeId: item.payeeId, ok: false, id: null, dryRun: false, refused: true, message: "Connect account missing" });
      continue;
    }
    const result = await stripe.createTransfer({
      amountCents: item.amountCents,
      destination: item.stripeAccountId,
      transferGroup: batchKey,
      idempotencyKey: `${batchKey}:${item.payeeKind}:${item.payeeId}`,
      description: item.payeeKind === "driver" ? "Rapidual driver pay" : "Rapidual store sales",
    });
    results.push({ ...result, payeeId: item.payeeId });
  }
  return results;
}
