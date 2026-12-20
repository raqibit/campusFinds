import { isLoopback, resolveWebMode } from "./deployment";

export const webConfig = resolveWebMode({
  apiBase: process.env.NEXT_PUBLIC_SAME_ORIGIN_API === "true" ? "/api" : process.env.NEXT_PUBLIC_API_BASE_URL,
  proxyEnabled: process.env.NEXT_PUBLIC_SAME_ORIGIN_API === "true",
  previewFixtures: process.env.NEXT_PUBLIC_PREVIEW_FIXTURES === "true",
  demo: process.env.NEXT_PUBLIC_DEMO_MODE,
  maintenance: process.env.NEXT_PUBLIC_MAINTENANCE_MODE,
  environment: process.env.NODE_ENV,
});

export const demoEnabled = webConfig.mode === "demo";

export function browserApiBase() {
  const base = webConfig.apiBase;
  if (typeof window === "undefined" || !isLoopback(window.location.hostname) || !base.startsWith("http")) return base;
  const url = new URL(base);
  // Use the same local cookie site as the active web tab.
  if (isLoopback(url.hostname)) url.hostname = window.location.hostname;
  return url.href;
}
