import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppCta } from "@/components/AppCta";
import { serviceAreaCityList } from "@/lib/company";
import { neighborCode } from "@/lib/neighborCode";

export const metadata: Metadata = { title: "From a neighbor", description: "Laundry picked up at your door, and brought back clean.", robots: { index: false } };

/** Where a neighbor's link lands. It shows the code and nothing about who sent it. What it's worth is in the app, from the server. */
export default async function NeighborPage({ params }: { params: Promise<{ code: string }> }) {
  const code = neighborCode((await params).code);
  if (!code) notFound();
  return (
    <div className="wrap store-hero">
      <p className="kicker">From a neighbor</p>
      <h1>Your laundry, picked up at your door</h1>
      <p className="lede">We pick up in {serviceAreaCityList()}, wash it, and bring it back. Enter this code in the app before your first pickup.</p>
      <p style={{ fontSize: 40, fontWeight: 700, letterSpacing: 6 }}>{code}</p>
      <div style={{ marginTop: 24 }}>
        <AppCta heading="Open Rapidual" />
      </div>
    </div>
  );
}
