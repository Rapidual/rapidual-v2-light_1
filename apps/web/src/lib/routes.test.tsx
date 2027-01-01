/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HomePage from "../app/page";
import PrivacyPage from "../app/privacy/page";
import RetailersPage from "../app/retailers/page";
import SupportPage from "../app/support/page";
import TermsPage from "../app/terms/page";
import { BagCalculator } from "../components/BagCalculator";
import { ZipChecker } from "../components/ZipChecker";
import { storeNameFromSlug, storeSlug, storefrontUrl } from "./company";
import { storeQrSvg } from "./qr";
import { lookupOrder } from "./track";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  notFound: () => {
    throw new Error("notFound");
  },
}));

afterEach(() => {
  cleanup();
});

describe("route rendering", () => {
  it("renders the landing page story, calculator, ZIP checker, and coming-soon impact", () => {
    render(<HomePage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/One driver/);
    expect(screen.getByRole("heading", { name: "Bag pricing" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Pilot ZIP checker" })).toBeTruthy();
    expect(screen.getAllByText("Coming soon").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/iPhone only/)).toBeTruthy();
  });

  it("renders retailer, privacy, terms, and support pages", () => {
    const retailers = render(<RetailersPage />);
    expect(retailers.getByRole("heading", { level: 1 }).textContent).toMatch(/Same-day delivery/);
    retailers.unmount();

    const privacy = render(<PrivacyPage />);
    expect(privacy.getByText(/60 days as anonymous search words/)).toBeTruthy();
    privacy.unmount();

    const terms = render(<TermsPage />);
    expect(terms.getByText(/\$100 per order/)).toBeTruthy();
    expect(terms.getByText(/48 hours/)).toBeTruthy();
    terms.unmount();

    const support = render(<SupportPage />);
    expect(support.getByText(/\(714\) 321-1421/)).toBeTruthy();
    expect(support.getByText(/December 25 and January 1/)).toBeTruthy();
  });

  it("updates the calculator and ZIP checker from real rules", async () => {
    const calc = render(<BagCalculator />);
    expect(calc.getAllByText("$6.00").length).toBeGreaterThan(0);
    expect(calc.getAllByText("$18.00").length).toBeGreaterThan(0);
    calc.unmount();

    render(<ZipChecker />);
    expect(screen.getByText("92660")).toBeTruthy();
    expect(screen.getByText("92649")).toBeTruthy();
  });

  it("builds a real storefront QR payload and keeps tracking honest when unconfigured", async () => {
    expect(storeSlug("harbor-goods")).toBe("harbor-goods");
    expect(storeNameFromSlug("harbor-goods")).toBe("Harbor Goods");
    expect(storefrontUrl("harbor-goods")).toBe("https://rapidual.com/store/harbor-goods");
    const svg = await storeQrSvg("harbor-goods");
    expect(svg).toContain("<svg");
    expect(svg).toContain("path");

    const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await expect(lookupOrder("11111111-1111-4111-8111-111111111111")).resolves.toEqual({ status: "unconfigured" });
    if (previousUrl) process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey;
  });
});

describe("the app button", () => {
  it("goes to the App Store once the app is there, and nowhere else", async () => {
    const { AppCta } = await import("@/components/AppCta");
    vi.stubEnv("NEXT_PUBLIC_APP_STORE_URL", "https://example.com/app");
    const { unmount } = render(<AppCta />);
    expect(screen.queryByRole("link", { name: "Open the App Store" })).toBeNull();
    unmount();
    vi.stubEnv("NEXT_PUBLIC_APP_STORE_URL", "https://apps.apple.com/us/app/rapidual/id6845322679");
    render(<AppCta />);
    expect(screen.getByRole("link", { name: "Open the App Store" }).getAttribute("href")).toContain("id6845322679");
    expect(screen.queryByText(/TestFlight|pilot/)).toBeNull();
    vi.unstubAllEnvs();
  });
});
