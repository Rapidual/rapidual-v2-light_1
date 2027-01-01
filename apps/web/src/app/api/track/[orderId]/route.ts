import { NextResponse } from "next/server";
import { lookupOrder } from "@/lib/track";

export async function GET(_request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const result = await lookupOrder(orderId);
  const status = result.status === "invalid" ? 400 : result.status === "error" ? 502 : 200;
  return NextResponse.json(result, { status });
}
