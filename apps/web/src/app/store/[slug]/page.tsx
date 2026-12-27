import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppCta } from "@/components/AppCta";
import { storeNameFromSlug, storeSlug, storefrontUrl } from "@/lib/company";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug: raw } = await params;
  const slug = storeSlug(raw);
  if (!slug) return { title: "Store" };
  const name = storeNameFromSlug(slug);
  return {
    title: name,
    description: `Same-day local delivery from ${name} with Rapidual.`,
    alternates: { canonical: storefrontUrl(slug) },
  };
}

export default async function StorePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug: raw } = await params;
  const slug = storeSlug(raw);
  if (!slug) notFound();
  const name = storeNameFromSlug(slug);

  return (
    <div className="wrap store-hero">
      <p className="kicker">Door QR · Rapidual</p>
      <h1>{name}</h1>
      <p className="lede">
        You scanned a Rapidual code at this store. Order in the iPhone app for same-day local delivery on a neighborhood route.
        Store names are shown in type only.
      </p>
      <p className="muted">This page does not invent hours, stock, or a live catalog. Those appear in the app only after the store is approved and live.</p>
      <div className="btn-row">
        <a className="btn btn-secondary" href={`/store/${slug}/qr`}>Print the door poster</a>
      </div>
      <div style={{ marginTop: 24 }}>
        <AppCta heading={`Open Rapidual for ${name}`} />
      </div>
    </div>
  );
}
