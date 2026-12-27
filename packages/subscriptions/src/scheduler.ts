import { todayPacific } from "./calendar.ts";
import { recurringSubscriptionsEnabled } from "./flag.ts";
import { generateOccurrences } from "./generator.ts";
import { buildB2BInvoice, monthlyUsageStatement, type StripeInvoicePayload, type UsageStatement } from "./invoices.ts";
import type {
  B2BAccount,
  B2BLocation,
  LaundrySubscription,
  RecurringOccurrence,
  SubscriptionSkip,
} from "./types.ts";

export interface SchedulerStore {
  flagValue(): Promise<unknown>;
  listActiveSubscriptions(): Promise<LaundrySubscription[]>;
  listSkips(): Promise<SubscriptionSkip[]>;
  listAccounts(): Promise<B2BAccount[]>;
  listLocations(): Promise<B2BLocation[]>;
  listOccurrences(): Promise<RecurringOccurrence[]>;
  upsertOccurrences(rows: RecurringOccurrence[]): Promise<number>;
  saveInvoice(accountId: string, periodStart: string, periodEnd: string, payload: StripeInvoicePayload, statement: UsageStatement): Promise<void>;
}

export interface SchedulerResult {
  enabled: boolean;
  generated: number;
  invoices: number;
  occurrences: RecurringOccurrence[];
}

function monthBounds(isoDate: string): { start: string; end: string } {
  const start = `${isoDate.slice(0, 7)}-01`;
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const endDate = new Date(Date.UTC(year, month, 0));
  const end = endDate.toISOString().slice(0, 10);
  return { start, end };
}

export async function runScheduler(
  store: SchedulerStore,
  options: { fromDate?: string; horizonDays?: number; billMonth?: boolean; closedDates?: readonly string[] } = {},
): Promise<SchedulerResult> {
  const enabled = recurringSubscriptionsEnabled(await store.flagValue());
  if (!enabled) return { enabled: false, generated: 0, invoices: 0, occurrences: [] };

  const fromDate = options.fromDate ?? todayPacific();
  const existing = await store.listOccurrences();
  const generated = generateOccurrences({
    fromDate,
    horizonDays: options.horizonDays,
    closedDates: options.closedDates,
    subscriptions: await store.listActiveSubscriptions(),
    skips: await store.listSkips(),
    accounts: await store.listAccounts(),
    locations: await store.listLocations(),
    existing,
  });
  const fresh = generated.filter((row) => !existing.some((have) => have.idempotencyKey === row.idempotencyKey));
  const written = fresh.length > 0 ? await store.upsertOccurrences(fresh) : 0;

  let invoices = 0;
  if (options.billMonth !== false) {
    const { start, end } = monthBounds(fromDate);
    const accounts = (await store.listAccounts()).filter((account) => account.status === "active");
    const locations = await store.listLocations();
    const all = generated;
    for (const account of accounts) {
      const statement = monthlyUsageStatement(account, locations, all, start, end);
      const payload = buildB2BInvoice(account, locations, all, start, end);
      await store.saveInvoice(account.id, start, end, payload, statement);
      invoices += 1;
    }
  }

  return { enabled: true, generated: written, invoices, occurrences: generated };
}

export function memorySchedulerStore(seed: {
  flag?: unknown;
  subscriptions?: LaundrySubscription[];
  skips?: SubscriptionSkip[];
  accounts?: B2BAccount[];
  locations?: B2BLocation[];
  occurrences?: RecurringOccurrence[];
} = {}): SchedulerStore & { occurrences: RecurringOccurrence[]; invoices: StripeInvoicePayload[] } {
  const occurrences = [...(seed.occurrences ?? [])];
  const invoices: StripeInvoicePayload[] = [];
  return {
    occurrences,
    invoices,
    flagValue: async () => seed.flag ?? { enabled: true },
    listActiveSubscriptions: async () => seed.subscriptions ?? [],
    listSkips: async () => seed.skips ?? [],
    listAccounts: async () => seed.accounts ?? [],
    listLocations: async () => seed.locations ?? [],
    listOccurrences: async () => occurrences,
    upsertOccurrences: async (rows) => {
      let written = 0;
      for (const row of rows) {
        if (!occurrences.some((have) => have.idempotencyKey === row.idempotencyKey)) {
          occurrences.push(row);
          written += 1;
        }
      }
      return written;
    },
    saveInvoice: async (_accountId, _start, _end, payload) => {
      invoices.push(payload);
    },
  };
}
