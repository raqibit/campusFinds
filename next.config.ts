import type { NextConfig } from "next";
import { apiRouting, resolveProxyTarget } from "./lib/deployment";

const routing = apiRouting(
  process.env.NEXT_PUBLIC_API_BASE_URL,
  process.env.API_PROXY_TARGET,
  process.env.VERCEL_ENV === "production",
);
const proxyTarget = resolveProxyTarget({
  ...routing,
  site: process.env.NEXT_PUBLIC_SITE_URL,
  hostingNames: [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL],
  local: process.env.NODE_ENV !== "production",
});

const privateHeaders = [
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_PREVIEW_FIXTURES: String(
      process.env.VERCEL_ENV === "preview" && process.env.CAMPUSFIND_PREVIEW_FIXTURES === "true",
    ),
    NEXT_PUBLIC_CAMPUS_NAME: process.env.CAMPUS_NAME || "University of Ibadan",
    NEXT_PUBLIC_CAMPUS_SHORT_NAME: (process.env.CAMPUS_SHORT_NAME || "UI").toUpperCase(),
    NEXT_PUBLIC_CAMPUS_EMAIL_DOMAIN: process.env.CAMPUS_EMAIL_DOMAIN || "ui.edu.ng",
    NEXT_PUBLIC_SAME_ORIGIN_API: String(Boolean(proxyTarget)),
  },
  poweredByHeader: false,
  ...(proxyTarget && {
    experimental: { proxyTimeout: 90_000 },
    async rewrites() {
      return [
        { source: "/api/:path*", destination: `${proxyTarget}/api/:path*` },
        { source: "/health", destination: `${proxyTarget}/health` },
        { source: "/ready", destination: `${proxyTarget}/ready` },
      ];
    },
  }),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
      // Only the reporting app can request video. Keep audio and embedded origins blocked.
      { source: "/", headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" }] },
      { source: "/api/:path*", headers: privateHeaders },
      { source: "/ready", headers: privateHeaders },
      { source: "/health", headers: privateHeaders },
      { source: "/recovery-tag", headers: [...privateHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/campusfind-sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      ...["report", "profile", "view", "post", "station", "oauth", "oauthError", "error", "error_description"].map(key => ({
        source: "/",
        has: [{ type: "query" as const, key }],
        headers: privateHeaders,
      })),
    ];
  },
};

export default nextConfig;
