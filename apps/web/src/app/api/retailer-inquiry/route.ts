import { NextResponse } from "next/server";
import { validateInquiry } from "@/lib/inquiry";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Send the form as JSON." }, { status: 400 });
  }
  const checked = validateInquiry((body ?? {}) as Record<string, string>);
  if (!checked.ok) {
    return NextResponse.json({ ok: false, errors: checked.errors, message: "Check the highlighted fields." }, { status: 400 });
  }

  const webhook = process.env.RETAILER_INQUIRY_WEBHOOK_URL?.trim();
  if (!webhook) {
    return NextResponse.json({
      ok: true,
      delivered: false,
      message: "Inquiry desk is not configured. Use email or phone.",
    });
  }

  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "rapidual.com/retailers", ...checked.value }),
    });
    if (!response.ok) {
      return NextResponse.json({ ok: false, delivered: false, message: "The inquiry desk did not accept that. Email or call us." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, delivered: true });
  } catch {
    return NextResponse.json({ ok: false, delivered: false, message: "The inquiry desk is unreachable. Email or call us." }, { status: 502 });
  }
}
