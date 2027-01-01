"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { COMPANY_NAME, MAILING_ADDRESS, SUPPORT_EMAIL, SUPPORT_HOURS, SUPPORT_PHONE } from "@/lib/company";

export function SiteFooter() {
  const path = usePathname();
  if (path.endsWith("/qr")) return null;
  return (
    <footer className="site-footer">
      <div className="wrap">
        <nav aria-label="Legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/support">Support</Link>
          <Link href="/retailers">For stores</Link>
        </nav>
        <p>
          {[COMPANY_NAME, MAILING_ADDRESS].filter(Boolean).join(" · ")}
        </p>
        <p>
          {SUPPORT_PHONE} · {SUPPORT_EMAIL} · {SUPPORT_HOURS}
        </p>
      </div>
    </footer>
  );
}
