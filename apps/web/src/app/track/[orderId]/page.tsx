import type { Metadata } from "next";
import { LiveTrackPortal } from "@/components/LiveTrackPortal";
import { TrackView } from "@/components/TrackView";
import { isOrderId } from "@/lib/track";

export const metadata: Metadata = {
  title: "Track order",
  description: "Live Rapidual order tracking in any mobile browser.",
};

export default async function TrackPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  if (isOrderId(orderId)) {
    return (
      <div className="wrap" style={{ padding: "32px 0" }}>
        <TrackView key={orderId} orderId={orderId} />
      </div>
    );
  }
  return <LiveTrackPortal key={orderId} token={orderId} />;
}
