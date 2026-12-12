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
