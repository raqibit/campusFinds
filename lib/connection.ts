import { createBackendReadiness, readinessProbe } from "./backend-readiness";
import { browserApiBase, webConfig } from "./client-config";

const configuredWindow = Number(process.env.NEXT_PUBLIC_API_STARTUP_MS);
const startupMs = Number.isFinite(configuredWindow) && configuredWindow >= 60_000 && configuredWindow <= 90_000
  ? configuredWindow : 75_000;

export const backend = createBackendReadiness({
  startupMs,
  probeTimeoutMs: 3_500,
  fallbackProbe: signal => readinessProbe(browserApiBase() + "/ready", signal),
  online: () => typeof navigator === "undefined" || navigator.onLine !== false,
  probe: signal => readinessProbe(browserApiBase().replace(/\/api$/, "/ready"), signal),
});

const disconnected = { phase: "connected", waiting: false, retrying: false, revision: 0 } as const;
export const initialConnection = webConfig.mode === "app" ? backend.initial : disconnected;
export const getConnection = () => webConfig.mode === "app" ? backend.getSnapshot() : disconnected;
