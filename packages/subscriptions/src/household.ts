import { err, ok, type EngineOutcome, type HouseholdMember, type LaundrySubscription } from "./types.ts";

export function memberRole(subscription: LaundrySubscription, userId: string): HouseholdMember["role"] | null {
  if (subscription.userId === userId) return "owner";
  return subscription.members.find((member) => member.userId === userId)?.role ?? null;
}

export function canAccessSubscription(subscription: LaundrySubscription, userId: string): boolean {
  return memberRole(subscription, userId) != null;
}

export function canManageBilling(subscription: LaundrySubscription, userId: string): boolean {
  return memberRole(subscription, userId) === "owner";
}

export function addHouseholdMember(
  subscription: LaundrySubscription,
  actorId: string,
  memberId: string,
): EngineOutcome<LaundrySubscription> {
  if (!canManageBilling(subscription, actorId)) return err("forbidden", "Only the household owner can add a member.");
  if (!memberId || memberId === subscription.userId) return err("invalid_member", "That person is already the owner.");
  if (subscription.members.some((member) => member.userId === memberId)) return ok(subscription);
  return ok({
    ...subscription,
    members: [...subscription.members, { userId: memberId, role: "member" }],
  });
}

export function removeHouseholdMember(
  subscription: LaundrySubscription,
  actorId: string,
  memberId: string,
): EngineOutcome<LaundrySubscription> {
  if (!canManageBilling(subscription, actorId)) return err("forbidden", "Only the household owner can remove a member.");
  return ok({
    ...subscription,
    members: subscription.members.filter((member) => member.userId !== memberId),
  });
}
