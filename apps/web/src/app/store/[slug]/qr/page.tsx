import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { storeNameFromSlug, storeSlug, storefrontUrl } from "@/lib/company";
import { storeQrSvg } from "@/lib/qr";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug: raw } = await params;
  const slug = storeSlug(raw);
  return { title: slug ? `Print QR · ${storeNameFromSlug(slug)}` : "Print QR" };
}

export default async function StoreQrPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug: raw } = await params;
  const slug = storeSlug(raw);
  if (!slug) notFound();
  const name = storeNameFromSlug(slug);
  const url = storefrontUrl(slug);
  const svg = await storeQrSvg(slug);

  return (
    <div className="qr-poster">
      <p className="kicker">Rapidual · Scan to shop</p>
      <h1>{name}</h1>
      <div dangerouslySetInnerHTML={{ __html: svg }} />
      <p>{url}</p>
      <p className="muted">Same-day local delivery on Rapidual laundry routes. iPhone pilot.</p>
      <div className="print-actions">
        <PrintButton />
      </div>
    </div>
  );
}
