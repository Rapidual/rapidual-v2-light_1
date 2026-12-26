import { renderPush } from "../../../../packages/shared/src/pushCopy.ts";
import { SUPPORT_EMAIL } from "../../../../packages/shared/src/support.ts";
import type { EmailPayload, NotifyEvent, NotifyRequest } from "./types.ts";

export interface RenderedNotice {
  title: string;
  body: string;
  url: string | null;
  emailSubject: string;
  emailText: string;
  emailTo: string | null;
  replyTo?: string;
}

const ORDER_URL = (orderId: string | null | undefined) => (orderId ? `/orders/${orderId}` : null);

function firstName(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function orderLabel(orderId: string | null | undefined): string {
  return orderId ? `#${orderId.slice(-4).toUpperCase()}` : "your order";
}

/** Words for one event. Push stays within the existing lock-screen limits when a matching event exists. */
export function renderNotice(req: NotifyRequest, from: string): RenderedNotice {
  const facts = req.facts;
  const order = orderLabel(facts.orderId);
  const name = firstName(facts.customerName);
  switch (req.event) {
    case "order.confirmed":
      return {
        title: "Pickup confirmed",
        body: facts.serviceDate ? `We'll pick up on ${facts.serviceDate}.` : "Your laundry pickup is booked.",
        url: ORDER_URL(facts.orderId),
        emailSubject: `Pickup confirmed, order ${order}`,
        emailText: [
          name ? `${name}, your laundry pickup is booked.` : "Your laundry pickup is booked.",
          "",
          `Order: ${order}`,
          facts.serviceDate ? `When: ${facts.serviceDate}` : "When: the day you chose",
          facts.bagCount ? `Bags: ${facts.bagCount}` : null,
          "",
          "We'll message you when your driver is on the way. You are not charged until WashHQ counts the bags.",
        ].filter((line) => line !== null).join("\n"),
        emailTo: facts.customerEmail ?? null,
      };
    case "driver.en_route": {
      const rendered = renderPush("laundry.driver_on_way", {
        driverName: facts.driverName,
        arrivalWindow: facts.arrivalWindow,
      });
      return {
        title: rendered?.title ?? "Your driver is on the way",
        body: rendered?.body ?? "Have your bags ready.",
        url: ORDER_URL(facts.orderId),
        emailSubject: `Your driver is on the way, order ${order}`,
        emailText: [
          rendered?.body ?? "Your driver is on the way. Have your bags ready.",
          "",
          `Order: ${order}`,
        ].join("\n"),
        emailTo: facts.customerEmail ?? null,
      };
    }
    case "laundry.checked_in": {
      const rendered = renderPush("laundry.at_washhq", { bagCount: facts.bagCount });
      return {
        title: rendered?.title ?? "Your bags are at WashHQ",
        body: rendered?.body ?? "We'll count them and send your receipt.",
        url: ORDER_URL(facts.orderId),
        emailSubject: `Checked in at WashHQ, order ${order}`,
        emailText: [
          "Your bags are checked in at WashHQ.",
          "We'll count them and send your receipt.",
          "",
          `Order: ${order}`,
        ].join("\n"),
        emailTo: facts.customerEmail ?? null,
      };
    }
    case "laundry.out_for_return": {
      const rendered = renderPush("laundry.out_for_return", {
        driverName: facts.driverName,
        arrivalWindow: facts.arrivalWindow,
      });
      return {
        title: rendered?.title ?? "Out for return",
        body: rendered?.body ?? "Your bags are on the way back.",
        url: ORDER_URL(facts.orderId),
        emailSubject: `Out for return delivery, order ${order}`,
        emailText: [
          rendered?.body ?? "Your bags are on the way back.",
          "",
          `Order: ${order}`,
        ].join("\n"),
        emailTo: facts.customerEmail ?? null,
      };
    }
    case "laundry.feedback_48h":
      return {
        title: "How did we do?",
        body: "Tell us how the laundry went. It takes a minute.",
        url: facts.orderId ? `/rate/${facts.orderId}` : ORDER_URL(facts.orderId),
        emailSubject: `How was order ${order}?`,
        emailText: [
          name ? `${name}, your laundry came back two days ago.` : "Your laundry came back two days ago.",
          "If you have a minute, rate the pickup and tell us how the clothes look.",
          "",
          `Order: ${order}`,
          "Open Rapidual and choose Rate on that order.",
        ].join("\n"),
        emailTo: facts.customerEmail ?? null,
      };
    case "report.escalated":
      return {
        title: "Problem report still open",
        body: "A customer report is still waiting.",
        url: null,
        emailSubject: `Escalation: problem report still open${facts.orderId ? `, order ${order}` : ""}`,
        emailText: [
          "A problem report is still open and needs a look.",
          "",
          `Report: ${facts.claimId ?? req.subjectId}`,
          `Order: ${facts.orderId ? order : "Not given"}`,
          `What: ${facts.issue ?? "Something else"}`,
          `From: ${facts.customerName ?? "A customer"}`,
          `Email: ${facts.customerEmail ?? "Not given"}`,
          "",
          "In their words:",
          facts.details?.trim() || "They didn't add details.",
          "",
          "The first email still goes through email-problem-report. This letter is the escalation.",
        ].join("\n"),
        emailTo: SUPPORT_EMAIL,
        replyTo: facts.customerEmail ?? undefined,
      };
  }
}

export function emailFromNotice(notice: RenderedNotice, from: string, idempotencyKey: string, escalateTo?: string | null): EmailPayload | null {
  const to = notice.emailTo === SUPPORT_EMAIL ? (escalateTo?.trim() || SUPPORT_EMAIL) : notice.emailTo;
  if (!to || !from) return null;
  return {
    to,
    from,
    subject: notice.emailSubject,
    text: notice.emailText,
    replyTo: notice.replyTo,
    idempotencyKey,
  };
}

export function eventWantsCustomer(event: NotifyEvent): boolean {
  return event !== "report.escalated";
}
