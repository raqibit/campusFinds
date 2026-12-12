import { campusName } from "./campus";
import { webConfig } from "./client-config";
import { resolveSiteOrigin } from "./deployment";

export const siteOrigin = resolveSiteOrigin({
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
  vercelProductionHost: process.env.VERCEL_PROJECT_PRODUCTION_URL,
  local: process.env.NODE_ENV !== "production",
});

export const indexPublicSite = Boolean(
  siteOrigin?.startsWith("https://") && process.env.NODE_ENV === "production"
  && !["preview", "development"].includes(process.env.VERCEL_ENV ?? "") && webConfig.mode === "app",
);

export const siteTitle = `CampusFind | ${campusName}`;
export const siteDescription = `Report, find and safely recover lost belongings at ${campusName}.`;
