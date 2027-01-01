import { linkTipMessage, type LinkTip } from "@rapidual/tracking-link";
import { trackingFunctionUrl } from "./liveTrack";

/** What the server said about a tip. `again` is a lost line: ask once more with the same tap, and it's still one charge. */
export type TipSaid =
  | { kind: "paid"; tip: LinkTip }
  | { kind: "bank"; clientSecret: string; tipId: string }
  | { kind: "wait"; tipId: string }
  | { kind: "again"; tipId?: string }
  | { kind: "no"; message: string; done: boolean };

export function stripeKey(): string | null {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
  return key && /^pk_(test|live)_/.test(key) ? key : null;
}

async function ask(body: Record<string, unknown>, fetchImpl: typeof fetch): Promise<TipSaid> {
  const url = trackingFunctionUrl(), anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anon) return { kind: "no", message: linkTipMessage("tips_off"), done: true };
  let res: Response, said: { ok?: boolean; code?: string; message?: string; tip?: LinkTip; clientSecret?: string; tipId?: string } | null;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { apikey: anon, Authorization: `Bearer ${anon}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    said = await res.json();
  } catch {
    return { kind: "again" };
  }
  if (said?.ok && said.tip?.state === "paid") return { kind: "paid", tip: said.tip };
  if (said?.ok && said.tip?.tipId) return { kind: "wait", tipId: said.tip.tipId };
  if (said?.code === "authentication_required" && said.clientSecret && said.tipId) return { kind: "bank", clientSecret: said.clientSecret, tipId: said.tipId };
  if (said?.code === "unknown" || !said?.code) return { kind: "again", tipId: said?.tipId };
  // These won't change if they press it again.
  const done = ["already", "closed", "limit", "expired", "disabled", "tips_off"].includes(said.code);
  return { kind: "no", message: said.message ?? linkTipMessage("invalid"), done };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WAITS = [1500, 3000, 6000, 10_000, 15_000];

/** Pays it, and keeps asking until somebody knows. The same tap every time. Null when nobody could say. */
export async function payLinkTip(input: { token: string; amountCents: number; confirmationToken: string; attemptId: string }, fetchImpl: typeof fetch = fetch, wait = pause): Promise<TipSaid | null> {
  let said = await ask({ action: "tip", ...input }, fetchImpl);
  for (const ms of WAITS) {
    if (said.kind !== "again" && said.kind !== "wait") return said;
    await wait(ms);
    said = said.tipId ? await ask({ action: "tip_check", token: input.token, tipId: said.tipId }, fetchImpl) : await ask({ action: "tip", ...input }, fetchImpl);
  }
  return said.kind === "again" || said.kind === "wait" ? null : said;
}
/** After the bank's check, or a page that was closed halfway. */
export async function checkLinkTip(token: string, tipId: string, fetchImpl: typeof fetch = fetch, wait = pause): Promise<TipSaid | null> {
  for (const ms of [0, ...WAITS]) {
    if (ms) await wait(ms);
    const said = await ask({ action: "tip_check", token, tipId }, fetchImpl);
    if (said.kind !== "again" && said.kind !== "wait") return said;
  }
  return null;
}
