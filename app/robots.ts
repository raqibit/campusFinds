import type { MetadataRoute } from "next";
import { indexPublicSite, siteOrigin } from "@/lib/site-config";

export default function robots(): MetadataRoute.Robots {
  if (!indexPublicSite || !siteOrigin) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/health", "/ready", "/campusfind-offline.html"] },
    sitemap: new URL("/sitemap.xml", siteOrigin).href,
  };
}
