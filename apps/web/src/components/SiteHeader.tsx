"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/retailers", label: "Retailers" },
  { href: "/support", label: "Support" },
] as const;

export function SiteHeader() {
  const path = usePathname();
  if (path.endsWith("/qr")) return null;
  return (
    <header className="site-header">
      <div className="wrap bar">
        <Link className="brand" href="/">
          <Image src="/icon.png" alt="" width={32} height={32} />
          Rapidual
        </Link>
        <nav className="nav" aria-label="Primary">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} aria-current={path === link.href ? "page" : undefined}>
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
