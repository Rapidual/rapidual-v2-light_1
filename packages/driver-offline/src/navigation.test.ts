import { describe, expect, it } from "vitest";
import { navigationUrls, navAppsFor, openNavigation, preferredNavApp } from "./navigation";

const pin = { lat: 33.6846, lng: -117.8265, address: "WashHQ, Irvine, CA 92614" };

describe("navigation URL building", () => {
  it("builds Apple, Google, and Waze links from coordinates", () => {
    expect(navigationUrls(pin, "apple")[0]).toContain("maps://?daddr=33.6846,-117.8265");
    expect(navigationUrls(pin, "google").at(-1)).toContain("destination=33.6846,-117.8265");
    expect(navigationUrls(pin, "waze")[0]).toContain("ll=33.6846,-117.8265");
  });

  it("falls back to the street address when the stop has no pin", () => {
    const place = { lat: null, lng: null, address: "100 Main St, Irvine, CA 92614" };
    expect(navigationUrls(place, "google").at(-1)).toContain(encodeURIComponent(place.address));
    expect(navigationUrls(place, "waze")[0]).toContain("q=");
  });

  it("does not offer Apple Maps on Android", () => {
    expect(navAppsFor("android")).toEqual(["google", "waze"]);
    expect(preferredNavApp("apple", "android")).toBe("google");
    expect(preferredNavApp("waze", "ios")).toBe("waze");
  });

  it("opens the preferred app when installed, otherwise a fallback", async () => {
    const opened: string[] = [];
    const result = await openNavigation(pin, "waze", "ios", {
      canOpen: async (url) => url.startsWith("comgooglemaps://"),
      open: async (url) => {
        opened.push(url);
      },
    });
    expect(result.app).toBe("google");
    expect(result.fallback).toBe(true);
    expect(opened[0]).toContain("comgooglemaps://");
  });

  it("uses the https fallback when no nav app is installed", async () => {
    const opened: string[] = [];
    const result = await openNavigation(pin, "apple", "ios", {
      canOpen: async () => false,
      open: async (url) => {
        opened.push(url);
      },
    });
    expect(result.fallback).toBe(true);
    expect(opened[0]).toMatch(/^https:\/\//);
  });
});
