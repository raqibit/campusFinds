import { abortable, type Readiness } from "./backend-readiness";
import { browserApiBase } from "./client-config";
import { backend } from "./connection";

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

function availabilityError(phase: Readiness["phase"]) {
  if (phase === "access") return new ApiRequestError("Access to the CampusFind service is restricted.", 403, "API_ACCESS_RESTRICTED");
  if (phase === "configuration") return new ApiRequestError("The CampusFind service address needs checking.", 503, "API_CONFIGURATION");
  if (phase === "offline") return new ApiRequestError("You’re offline. Check your internet connection.", 0, "OFFLINE");
  if (phase === "database") return new ApiRequestError("CampusFind is waiting for its database connection.", 503, "DATABASE_UNAVAILABLE");
  return new ApiRequestError("CampusFind cannot be reached right now. Try reconnecting.", 503, "API_UNAVAILABLE");
}

const mailRequests = new Set(["/auth/register", "/auth/resend-verification", "/auth/password-reset/request", "/staff/invitations", "/staff/owner-invite"]);

async function fetchJson(url: string, options: RequestInit, timeoutMs = 15_000) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) cancel();
  options.signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, options.body instanceof FormData ? 90_000 : timeoutMs);
  try {
    const response = await fetch(url, { ...options, cache: "no-store", signal: controller.signal });
    const body = response.status === 204 ? "" : await response.text();
    let payload;
    try { payload = body ? JSON.parse(body) : null; } catch { payload = null; }
    if (response.status === 503 && payload?.error?.code === "DATABASE_UNAVAILABLE") throw availabilityError("database");
    if ([502, 504].includes(response.status) || (response.status === 503 && (!payload?.error?.code || payload.error.code === "BACKEND_STARTING"))) {
      throw availabilityError("unavailable");
    }
    if (response.ok && response.status !== 204 && payload == null) {
      throw new ApiRequestError("CampusFind returned an unreadable response. Please try again.", response.status, "INVALID_RESPONSE");
    }
    return { response, payload };
  } catch (issue) {
    if (options.signal?.aborted) throw new DOMException("Request cancelled.", "AbortError");
    if (issue instanceof ApiRequestError) throw issue;
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw availabilityError("offline");
    if (controller.signal.aborted) throw new ApiRequestError("The request took too long. Please try again.", 408, "REQUEST_TIMEOUT");
    throw availabilityError("unavailable");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

const availabilityCodes = new Set(["API_UNAVAILABLE", "REQUEST_TIMEOUT", "OFFLINE", "DATABASE_UNAVAILABLE"]);
const noRefreshPaths = new Set(["/auth/login", "/auth/appeal", ...mailRequests, "/auth/verify-email", "/auth/password-reset/confirm", "/auth/refresh", "/auth/logout"]);
const sessionErrors = new Set(["AUTH_REQUIRED", "INVALID_TOKEN", "SESSION_REVOKED", "SESSION_SCOPE_INVALID", "ACCOUNT_UNAVAILABLE"]);
export const sessionExpiredEvent = "campusfind:session-expired";
let sessionRevision = 0;
let accountRevision = 0;

// Rotation keeps the same principal. Signing in or out starts a different
// lifetime, so requests waiting for connectivity cannot cross that boundary.
export function accountChanged() {
  sessionRevision += 1;
  accountRevision += 1;
}

export async function waitForRotation() {
  await refreshInFlight?.catch(() => false);
}

let refreshInFlight: Promise<boolean> | undefined;

async function rotateAccess(base: string, revision: number) {
  if (revision !== sessionRevision) return true;
  const { response, payload } = await fetchJson(base + "/auth/refresh", {
    method: "POST",
    credentials: "include",
    headers: { "X-CampusFind-Client": "1" },
  });
  if (sessionRevision !== revision) return true;
  if (response.ok) {
    sessionRevision += 1;
    return true;
  }
  if (response.status !== 401) {
    throw new ApiRequestError(payload?.error?.message || "Your session could not be checked. Try again shortly.", response.status, payload?.error?.code);
  }
  // A different tab may already have replaced these single-use cookies.
  const current = await fetchJson(base + "/auth/me", { credentials: "include" });
  if (current.response.ok) return true;
  if (current.response.status === 401 && sessionRevision === revision && typeof window !== "undefined") {
    window.dispatchEvent(new Event(sessionExpiredEvent));
  }
  return false;
}

async function refreshAcrossTabs(base: string, revision: number): Promise<boolean> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return rotateAccess(base, revision);
  return await locks.request("campusfind-session", async () => {
    // Check the shared cookie again after waiting for another tab's rotation.
    const current = await fetchJson(base + "/auth/me", { credentials: "include" });
    if (current.response.ok) return true;
    if (current.response.status !== 401) throw new ApiRequestError("Unable to confirm your session. Try again.", current.response.status);
    return rotateAccess(base, revision);
  });
}

function refreshAccess(base: string, revision: number) {
  if (revision !== sessionRevision) return Promise.resolve(true);
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = refreshAcrossTabs(base, revision).finally(() => { refreshInFlight = undefined; });
  return refreshInFlight;
}

export async function request<T>(path: string, options: RequestInit = {}, token?: string, allowRefresh = true) {
  const base = browserApiBase();
  const account = accountRevision;
  function checkAccount() {
    if (account !== accountRevision || options.signal?.aborted) {
      throw new DOMException("Request cancelled.", "AbortError");
    }
  }
  if (!base) throw new ApiRequestError("CampusFind account and report services are unavailable.", 503, "API_CONFIGURATION");
  const browser = typeof window !== "undefined";
  const read = ["GET", "HEAD"].includes((options.method || "GET").toUpperCase());
  // The public browse endpoint already checks database readiness. Start the first
  // list read alongside the shared probe. Keep writes and private data gated.
  const connection = backend.getSnapshot();
  const earlyBrowse = browser && read && path.startsWith("/reports?") &&
    connection.phase === "checking" && navigator.onLine !== false;
  if (browser && connection.waiting && !earlyBrowse) {
    const state = await abortable(backend.ensure(), options.signal);
    if (state.waiting) throw availabilityError(state.phase);
  }
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (!read) headers.set("X-CampusFind-Client", "1");
  const send = (includeBearer: boolean) => {
    checkAccount();
    const requestHeaders = new Headers(headers);
    if (includeBearer && token) requestHeaders.set("Authorization", `Bearer ${token}`);
    const fetchRequest = () => fetchJson(`${base}${path}`, { ...options, credentials: "include", headers: requestHeaders }, mailRequests.has(path) ? 45_000 : undefined);
    // Serialize the cookie check with rotations in other tabs. Release the lock
    // before a 401 can start refreshAcrossTabs, which takes the same lock.
    if (path === "/auth/me?optional=true" && browser && navigator.locks) {
      return navigator.locks.request("campusfind-session", { signal: options.signal ?? undefined }, fetchRequest);
    }
    return fetchRequest();
  };
  const revision = sessionRevision;
  let result;
  try {
    result = await send(true);
  } catch (issue) {
    if (!browser || !(issue instanceof ApiRequestError)) throw issue;
    const wakingPage = earlyBrowse && issue.code === "INVALID_RESPONSE";
    if (!wakingPage && !availabilityCodes.has(issue.code ?? "")) throw issue;
    const recovery = backend.recover();
    if (!read) throw issue;
    const state = await abortable(recovery, options.signal);
    if (state.waiting) throw state.phase === "unavailable" ? issue : availabilityError(state.phase);
    result = await send(true);
  }
  checkAccount();
  if (allowRefresh && result.response.status === 401 && !noRefreshPaths.has(path) && sessionErrors.has(result.payload?.error?.code)) {
    const refreshed = await abortable(refreshAccess(base, revision), options.signal);
    checkAccount();
    if (refreshed) {
      if (!read) throw new ApiRequestError("Your session has been restored. Submit this action again.", 401, "SESSION_REFRESHED");
      const retriedRevision = sessionRevision;
      result = await send(false);
      checkAccount();
      if (browser && sessionRevision === retriedRevision && result.response.status === 401 && sessionErrors.has(result.payload?.error?.code)) {
        // The refresh response may have arrived without the browser retaining its cookie.
        window.dispatchEvent(new Event(sessionExpiredEvent));
      }
    }
  }
  const { response, payload } = result;
  if (!response.ok) {
    const fallback = response.status === 413 && options.body instanceof FormData ? "The upload was too large. Crop the photo or choose a smaller file."
      : response.status === 429 ? "Too many requests. Wait a moment and try again."
      : response.status >= 500 ? "CampusFind could not finish this request. Please try again shortly."
      : "CampusFind could not complete the request.";
    throw new ApiRequestError(
      payload?.error?.message || fallback,
      response.status,
      payload?.error?.code,
      response.headers.get("x-request-id") ?? undefined,
    );
  }
  return payload as T;
}
