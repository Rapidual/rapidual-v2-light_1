import type { Metadata } from "next";
import { TrackView } from "@/components/TrackView";

export const metadata: Metadata = {
  title: "Track order",
  description: "Live Rapidual order status in Safari.",
};

export default async function TrackPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return (
    <div className="wrap" style={{ padding: "32px 0" }}>
      <TrackView key={orderId} orderId={orderId} />
    </div>
  );
}
