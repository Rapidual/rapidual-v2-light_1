import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = "https://rapidual.com";
  return ["", "/retailers", "/privacy", "/terms", "/support"].map((path) => ({
    url: `${origin}${path || "/"}`,
    changeFrequency: "weekly",
    priority: path === "" ? 1 : 0.6,
  }));
}
