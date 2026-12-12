import type { MetadataRoute } from "next";
import { indexPublicSite, siteOrigin } from "@/lib/site-config";

export default function sitemap(): MetadataRoute.Sitemap {
  return indexPublicSite && siteOrigin ? ["/", "/help"].map(path => ({ url: new URL(path, siteOrigin).href })) : [];
}
