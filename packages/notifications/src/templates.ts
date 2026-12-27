import { supportContactLine, supportContactShort } from "./supportLine.ts";
import type { Channel, Milestone, MilestoneFacts, RenderedMessage } from "./types.ts";

function firstName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "your driver" || lower === "customer") return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function bags(count: number | null | undefined): string {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return "your bags";
  return count === 1 ? "your 1 bag" : `your ${count} bags`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function copyFor(milestone: Milestone, facts: MilestoneFacts): { title: string; body: string; sms: string } {
  const name = firstName(facts.driverName);
  const bagText = bags(facts.bagCount);
  switch (milestone) {
    case "pickup_en_route":
      return {
        title: "Your driver is on the way",
        body: name ? `${name} is headed to you for pickup. Have ${bagText} ready.` : `Your driver is headed to you for pickup. Have ${bagText} ready.`,
        sms: name ? `Rapidual: ${name} is on the way for pickup. Have ${bagText} ready.` : `Rapidual: Your driver is on the way for pickup. Have ${bagText} ready.`,
      };
    case "driver_arriving_soon": {
      const mins = typeof facts.etaMinutes === "number" && facts.etaMinutes > 0 ? Math.round(facts.etaMinutes) : 5;
      return {
        title: "Arriving in about 5 min",
        body: name ? `${name} is about ${mins} minutes away.` : `Your driver is about ${mins} minutes away.`,
        sms: name ? `Rapidual: ${name} is about ${mins} min away.` : `Rapidual: Your driver is about ${mins} min away.`,
      };
    }
    case "bags_picked_up":
      return {
        title: "Bags picked up",
        body: `${bagText[0]!.toUpperCase()}${bagText.slice(1)} ${facts.bagCount === 1 ? "is" : "are"} headed to WashHQ.`,
        sms: `Rapidual: We picked up ${bagText}. Headed to WashHQ.`,
      };
    case "bags_scanned_washhq":
      return {
        title: "Bags arrived at WashHQ",
        body: "WashHQ scanned your bags in. We'll wash, dry, and fold them next.",
        sms: "Rapidual: WashHQ scanned your bags in.",
      };
    case "washhq_washing_folding":
      return {
        title: "WashHQ is on it",
        body: "Your laundry is being washed and folded. We'll tell you when it's out for delivery.",
        sms: "Rapidual: WashHQ is washing and folding your laundry.",
      };
    case "out_for_delivery":
      return {
        title: "Out for delivery",
        body: name ? `${name} is bringing your order back to you.` : "Your order is on the way back to you.",
        sms: name ? `Rapidual: ${name} is bringing your order back.` : "Rapidual: Your order is out for delivery.",
      };
    case "delivered_with_pod": {
      const photo = facts.podUrl?.trim();
      return {
        title: "Delivered",
        body: photo ? "Your order is at your door. Open to see the drop-off photo." : "Your order is at your door.",
        sms: photo ? `Rapidual: Delivered. Photo: ${photo}` : "Rapidual: Your order was delivered.",
      };
    }
    case "retail_item_substitution": {
      const from = facts.originalItem?.trim() || "an item";
      const to = facts.substituteItem?.trim() || "a similar item";
      return {
        title: "Approve a substitution?",
        body: `${from} is unavailable. Reply to approve ${to}, or we'll leave it off.`,
        sms: `Rapidual: ${from} is out. Approve ${to}? Open the app to answer.`,
      };
    }
    case "order_confirmed":
      return { title: "We have your order", body: "You're all set. We'll tell you at each step.", sms: "Rapidual: We have your order. We'll tell you at each step." };
    case "store_purchased":
      return { title: "It's bought", body: "We bought your order. A driver picks it up next.", sms: "Rapidual: We bought your order. A driver picks it up next." };
    case "ready_for_return":
      return { title: "Your laundry is clean", body: "It's folded and ready to come home. We'll tell you when a driver has it.", sms: "Rapidual: Your laundry is clean. We'll tell you when a driver has it." };
    case "post_delivery_48h_check":
      return {
        title: "How did we do?",
        body: "If anything isn't right, you can ask for a free rewash or a refund within 48 hours of delivery.",
        sms: "Rapidual: How was your order? A free rewash or refund is open for 48 hours after delivery.",
      };
  }
}

function htmlEmail(title: string, body: string, facts: MilestoneFacts): string {
  const support = supportContactLine();
  const link = facts.podUrl || facts.approvalUrl || facts.trackUrl;
  const cta = facts.approvalUrl ? "Review substitution" : facts.podUrl ? "See drop-off photo" : "Track order";
  const button = link
    ? `<p style="margin:24px 0 0"><a href="${escapeHtml(link)}" style="background:#111;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block">${escapeHtml(cta)}</a></p>`
    : "";
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;background:#f6f4f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1a1a1a">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f4f1;padding:24px 0">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#fff;border-radius:16px;padding:32px">
            <tr><td style="font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6560">Rapidual</td></tr>
            <tr><td style="padding-top:12px;font-size:24px;font-weight:650">${escapeHtml(title)}</td></tr>
            <tr><td style="padding-top:12px;font-size:16px;line-height:1.5">${escapeHtml(body)}</td></tr>
            <tr><td>${button}</td></tr>
            <tr><td style="padding-top:28px;font-size:13px;line-height:1.5;color:#6b6560">${escapeHtml(support)}</td></tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function renderMilestone(milestone: Milestone, channel: Channel, facts: MilestoneFacts): RenderedMessage {
  const copy = copyFor(milestone, facts);
  const support = supportContactLine();
  const emailText = `${copy.body}\n\n${support}`;
  const sms = `${copy.sms} ${supportContactShort()}`.trim();
  return {
    milestone,
    channel,
    title: copy.title,
    body: copy.body,
    sms,
    emailSubject: copy.title,
    emailText,
    emailHtml: htmlEmail(copy.title, copy.body, facts),
  };
}

export function renderAllChannels(milestone: Milestone, facts: MilestoneFacts): Record<Channel, RenderedMessage> {
  return {
    push: renderMilestone(milestone, "push", facts),
    sms: renderMilestone(milestone, "sms", facts),
    email: renderMilestone(milestone, "email", facts),
  };
}
