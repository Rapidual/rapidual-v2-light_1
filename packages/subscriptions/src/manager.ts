import { addB2BLocation, createB2BAccount } from "./b2b.ts";
import { todayPacific } from "./calendar.ts";
import { recurringSubscriptionsEnabled } from "./flag.ts";
import { addHouseholdMember, canAccessSubscription, removeHouseholdMember } from "./household.ts";
import { ledgerBalance, openBundle, redeemBags, type LedgerState } from "./ledger.ts";
import { bundlePriceCents } from "./pricing.ts";
import {
  cancelSubscription,
  changePickupPreference,
  createConsumerPlan,
  pauseSubscription,
  resumeSubscription,
  skipNextPickup,
} from "./plans.ts";
import { nextConsumerPickup } from "./generator.ts";
import {
  err,
  type B2BAccount,
  type B2BLocation,
  type B2BOrgType,
  type B2BPricingKind,
  type Cadence,
  type EngineOutcome,
  type InvoiceTerms,
  type LaundrySubscription,
  type PickupWindowId,
  type PlanDiscount,
  type SubscriptionSkip,
} from "./types.ts";

export interface ManagerStore {
  flagValue(): Promise<unknown>;
  getSubscription(id: string): Promise<LaundrySubscription | null>;
  listSubscriptionsForUser(userId: string): Promise<LaundrySubscription[]>;
  saveSubscription(row: LaundrySubscription): Promise<void>;
  listSkips(subscriptionId: string): Promise<SubscriptionSkip[]>;
  saveSkip(skip: SubscriptionSkip): Promise<void>;
  getBundle(id: string): Promise<LedgerState | null>;
  saveBundle(state: LedgerState): Promise<void>;
  getAccount(id: string): Promise<B2BAccount | null>;
  saveAccount(account: B2BAccount): Promise<void>;
  listLocations(accountId: string): Promise<B2BLocation[]>;
  saveLocation(location: B2BLocation): Promise<void>;
}

export interface ManagerRequest {
  action: string;
  userId: string;
  body: Record<string, unknown>;
  now?: Date;
}

function str(body: Record<string, unknown>, key: string): string {
  return typeof body[key] === "string" ? body[key] : "";
}

function num(body: Record<string, unknown>, key: string): number {
  return typeof body[key] === "number" ? body[key] : Number(body[key]);
}

function discountOf(body: Record<string, unknown>): PlanDiscount {
  const raw = body.discount;
  if (!raw || typeof raw !== "object") return {};
  const row = raw as { percentBps?: unknown; cents?: unknown };
  return {
    percentBps: typeof row.percentBps === "number" ? row.percentBps : undefined,
    cents: typeof row.cents === "number" ? row.cents : undefined,
  };
}

async function requireFlag(store: ManagerStore): Promise<EngineOutcome<true>> {
  if (!recurringSubscriptionsEnabled(await store.flagValue())) {
    return err("off", "Recurring laundry isn't open yet.");
  }
  return { ok: true, value: true };
}

async function loadOwnedSubscription(
  store: ManagerStore,
  userId: string,
  id: string,
): Promise<EngineOutcome<LaundrySubscription>> {
  const row = await store.getSubscription(id);
  if (!row || !canAccessSubscription(row, userId)) return err("not_found", "That plan isn't on this account.");
  return { ok: true, value: row };
}

export async function handleManagerAction(store: ManagerStore, request: ManagerRequest): Promise<EngineOutcome<unknown>> {
  const gated = await requireFlag(store);
  if (!gated.ok) return gated;
  const now = request.now ?? new Date();
  const today = todayPacific(now);
  const body = request.body;

  switch (request.action) {
    case "create_plan": {
      const created = createConsumerPlan({
        id: str(body, "id") || crypto.randomUUID(),
        userId: request.userId,
        cadence: str(body, "cadence") as Cadence,
        pickupWeekday: num(body, "pickupWeekday"),
        windowId: str(body, "windowId") as PickupWindowId,
        bagsPerPickup: num(body, "bagsPerPickup"),
        addressId: str(body, "addressId"),
        zip: str(body, "zip"),
        discount: discountOf(body),
        today,
      });
      if (!created.ok) return created;
      await store.saveSubscription(created.value);
      return created;
    }
    case "pause": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const paused = pauseSubscription(loaded.value, request.userId, str(body, "pausedUntil") || null);
      if (!paused.ok) return paused;
      await store.saveSubscription(paused.value);
      return paused;
    }
    case "resume": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const resumed = resumeSubscription(loaded.value, request.userId);
      if (!resumed.ok) return resumed;
      await store.saveSubscription(resumed.value);
      return resumed;
    }
    case "cancel": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const canceled = cancelSubscription(loaded.value, request.userId);
      if (!canceled.ok) return canceled;
      await store.saveSubscription(canceled.value);
      return canceled;
    }
    case "change_preference": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const changed = changePickupPreference(
        loaded.value,
        request.userId,
        num(body, "pickupWeekday"),
        str(body, "windowId") as PickupWindowId,
        today,
      );
      if (!changed.ok) return changed;
      await store.saveSubscription(changed.value);
      return changed;
    }
    case "skip_next": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const skips = await store.listSkips(loaded.value.id);
      const next = nextConsumerPickup(loaded.value, skips, today);
      if (!next) return err("no_pickup", "There is no upcoming pickup to skip.");
      const skipped = skipNextPickup(loaded.value, request.userId, next, skips, now);
      if (!skipped.ok) return skipped;
      await store.saveSkip(skipped.value);
      return skipped;
    }
    case "add_member": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const added = addHouseholdMember(loaded.value, request.userId, str(body, "memberId"));
      if (!added.ok) return added;
      await store.saveSubscription(added.value);
      return added;
    }
    case "remove_member": {
      const loaded = await loadOwnedSubscription(store, request.userId, str(body, "subscriptionId"));
      if (!loaded.ok) return loaded;
      const removed = removeHouseholdMember(loaded.value, request.userId, str(body, "memberId"));
      if (!removed.ok) return removed;
      await store.saveSubscription(removed.value);
      return removed;
    }
    case "buy_bundle": {
      const bags = Math.floor(num(body, "bags"));
      const opened = openBundle({
        id: str(body, "id") || crypto.randomUUID(),
        userId: request.userId,
        bags,
        priceCents: bundlePriceCents(bags, discountOf(body)),
        expiresOn: str(body, "expiresOn") || null,
        idempotencyKey: str(body, "idempotencyKey") || `buy:${request.userId}:${bags}:${today}`,
      });
      if (!opened.ok) return opened;
      await store.saveBundle(opened.value);
      return opened;
    }
    case "redeem_bundle": {
      const state = await store.getBundle(str(body, "bundleId"));
      if (!state || state.bundle.userId !== request.userId) return err("not_found", "That prepaid bundle isn't on this account.");
      const redeemed = redeemBags(
        state,
        num(body, "bags"),
        str(body, "idempotencyKey") || `redeem:${state.bundle.id}:${num(body, "bags")}:${today}`,
        str(body, "occurrenceId") || null,
        today,
      );
      if (!redeemed.ok) return redeemed;
      await store.saveBundle(redeemed.value);
      return { ok: true, value: { ...redeemed.value, remaining: ledgerBalance(redeemed.value) } };
    }
    case "create_b2b_account": {
      const created = createB2BAccount({
        id: str(body, "id") || crypto.randomUUID(),
        ownerUserId: request.userId,
        orgName: str(body, "orgName"),
        orgType: str(body, "orgType") as B2BOrgType,
        pricingKind: str(body, "pricingKind") as B2BPricingKind,
        perBagCents: num(body, "perBagCents"),
        flatMonthlyCents: num(body, "flatMonthlyCents"),
        terms: str(body, "terms") as InvoiceTerms,
        stripeCustomerId: str(body, "stripeCustomerId") || null,
      });
      if (!created.ok) return created;
      await store.saveAccount(created.value);
      return created;
    }
    case "add_b2b_location": {
      const account = await store.getAccount(str(body, "accountId"));
      if (!account || account.ownerUserId !== request.userId) return err("not_found", "That commercial account isn't on this login.");
      const location = addB2BLocation({
        id: str(body, "id") || crypto.randomUUID(),
        account,
        label: str(body, "label"),
        line1: str(body, "line1"),
        city: str(body, "city"),
        zip: str(body, "zip"),
        pickupWeekday: num(body, "pickupWeekday"),
        windowId: str(body, "windowId") as PickupWindowId,
        bagsPerPickup: num(body, "bagsPerPickup"),
        cadence: (str(body, "cadence") || "weekly") as Cadence,
        anchorDate: str(body, "anchorDate") || today,
      });
      if (!location.ok) return location;
      await store.saveLocation(location.value);
      return location;
    }
    case "list_plans": {
      return { ok: true, value: await store.listSubscriptionsForUser(request.userId) };
    }
    default:
      return err("bad_request", "Unknown action.");
  }
}

export function memoryManagerStore(flag: unknown = { enabled: true }): ManagerStore & {
  subscriptions: Map<string, LaundrySubscription>;
  skips: SubscriptionSkip[];
  bundles: Map<string, LedgerState>;
  accounts: Map<string, B2BAccount>;
  locations: Map<string, B2BLocation>;
} {
  const subscriptions = new Map<string, LaundrySubscription>();
  const skips: SubscriptionSkip[] = [];
  const bundles = new Map<string, LedgerState>();
  const accounts = new Map<string, B2BAccount>();
  const locations = new Map<string, B2BLocation>();
  return {
    subscriptions,
    skips,
    bundles,
    accounts,
    locations,
    flagValue: async () => flag,
    getSubscription: async (id) => subscriptions.get(id) ?? null,
    listSubscriptionsForUser: async (userId) =>
      [...subscriptions.values()].filter((row) => canAccessSubscription(row, userId)),
    saveSubscription: async (row) => {
      subscriptions.set(row.id, row);
    },
    listSkips: async (subscriptionId) => skips.filter((skip) => skip.subscriptionId === subscriptionId),
    saveSkip: async (skip) => {
      if (!skips.some((row) => row.subscriptionId === skip.subscriptionId && row.pickupOn === skip.pickupOn)) skips.push(skip);
    },
    getBundle: async (id) => bundles.get(id) ?? null,
    saveBundle: async (state) => {
      bundles.set(state.bundle.id, state);
    },
    getAccount: async (id) => accounts.get(id) ?? null,
    saveAccount: async (account) => {
      accounts.set(account.id, account);
    },
    listLocations: async (accountId) => [...locations.values()].filter((row) => row.accountId === accountId),
    saveLocation: async (location) => {
      locations.set(location.id, location);
    },
  };
}
