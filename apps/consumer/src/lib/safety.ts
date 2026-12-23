import { stageLabel } from "@rapidual/utils";
import type { OrderStage } from "@rapidual/shared";

/** Text the customer shares through the phone's share sheet. Nothing is sent by Rapidual. */
export function orderStatusMessage(o: { stage: OrderStage; bags: number; driverName?: string | null }): string {
  const bags = `${o.bags} ${o.bags === 1 ? "bag" : "bags"}`;
  const driver = o.driverName ? ` Driver: ${o.driverName.replace(/\.$/, "")}.` : "";
  return `My Rapidual laundry order (${bags}) is ${stageLabel(o.stage).toLowerCase()}.${driver}`;
}

/** tel: link with only the characters a dialer uses. */
export const telUrl = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

export const SAFETY_TIPS = [
  "Check the driver's name in the app before you hand over bags.",
  "Keep your phone charged while a pickup or delivery is on the way.",
  "Share your order status with someone you trust.",
  "In an emergency, call 911 first. Then report it on the order.",
];
