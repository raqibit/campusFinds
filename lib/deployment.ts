const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopback(hostname: string) {
  return loopbackHosts.has(hostname);
}

function parseHttpUrl(value: string | undefined, allowLocal: boolean) {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || url.search || url.hash) return undefined;
    if (isLoopback(url.hostname)) {
      return allowLocal && ["http:", "https:"].includes(url.protocol) ? url : undefined;
    }
    return url.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

export function deploymentOrigin(value: string | undefined, allowLocal = false) {
  const url = parseHttpUrl(value, allowLocal);
  return url?.pathname === "/" ? url.origin : undefined;
}

// A single server-only target is enough for new installations. Accept the old
// absolute API URL on Vercel production without exposing a second browser route.
export function apiRouting(apiBase: string | undefined, target: string | undefined, production: boolean) {
  const base = apiBase?.trim();
  if (!base || base === "/api" || base === "/api/") {
    return { apiBase: target?.trim() ? "/api" : base, target };
  }
  if (!production) return { apiBase: base, target };
  const url = parseHttpUrl(base, false);
  if (!url || !/^\/api\/?$/.test(url.pathname)) throw new Error("Invalid production API base.");
  if (target?.trim() && deploymentOrigin(target) !== url.origin) {
    throw new Error("API_PROXY_TARGET and NEXT_PUBLIC_API_BASE_URL refer to different services.");
  }
  return { apiBase: "/api", target: url.origin };
}

export function resolveProxyTarget(input: {
  apiBase?: string;
  target?: string;
  site?: string;
  hostingNames?: (string | undefined)[];
  local: boolean;
}) {
  if (input.apiBase?.trim().replace(/\/$/, "") !== "/api") return undefined;
  const target = deploymentOrigin(input.target, input.local);
  if (!target) {
    throw new Error("API_PROXY_TARGET must be the HTTPS API origin without /api, credentials or a query. Local development also accepts a loopback HTTP origin.");
  }
  const webOrigins = [deploymentOrigin(input.site, input.local),
    ...(input.hostingNames ?? []).map(host => host && deploymentOrigin("https://" + host))];
  if (webOrigins.includes(target)) throw new Error("API_PROXY_TARGET points back to the frontend. Use the Express API origin.");
  return target;
}

export function resolveWebMode(input: {
  apiBase?: string;
  proxyEnabled?: boolean;
  previewFixtures?: boolean;
  demo?: string;
  maintenance?: string;
  environment: string;
}) {
  const local = input.environment !== "production";
  const url = parseHttpUrl(input.apiBase, local);
  let apiBase = "";
  if (input.apiBase?.trim().replace(/\/$/, "") === "/api" && input.proxyEnabled) {
    apiBase = "/api";
  } else if (url && /^\/api\/?$/.test(url.pathname)) {
    apiBase = url.origin + "/api";
  }

  if (input.maintenance === "true") return { mode: "maintenance", apiBase: "" } as const;
  // An explicit API setting, even a malformed one, must never silently switch to fixtures.
  if (input.previewFixtures && !input.apiBase?.trim()) return { mode: "demo", apiBase: "" } as const;
  if (local && input.demo === "true") return { mode: "demo", apiBase: "" } as const;
  if (apiBase) return { mode: "app", apiBase } as const;
  return { mode: "configuration", apiBase: "" } as const;
}

export function resolveSiteOrigin(input: { siteUrl?: string; vercelProductionHost?: string; local: boolean }) {
  const configured = deploymentOrigin(input.siteUrl, input.local);
  if (configured) return configured;
  const vercelOrigin = input.vercelProductionHost && deploymentOrigin(`https://${input.vercelProductionHost}`);
  return vercelOrigin || (input.local ? "http://localhost:3000" : undefined);
}
