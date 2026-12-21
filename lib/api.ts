import type { ItemCategory, PhotoKind, ReportType, TimeWindow } from "@/lib/types";
import type { StatusReaction, StatusTone } from "@/server/src/config/campus-status";
import type { StudyActivity } from "@/server/src/config/study-tracker";
import type { CampusRoomId, ChatPreferences } from "@/server/src/config/chat";
import type { MatchFeedbackReason } from "@/server/src/config/match-feedback";
import { abortable, type Readiness } from "./backend-readiness";
import { browserApiBase, demoEnabled, webConfig } from "./client-config";
import { backend } from "./connection";
import { prepareImageForUpload } from "./image-preparation";
export const sessionStorageKey = "campusfind_session";
export const staffLockChannel = "campusfind_staff_lock";

import type { CampusMemberScope, ProfileDetails } from "@/server/src/config/profile-options";

export interface ApiSession {
  token: string;
  user: {
    id: string;
    fullName: string;
    email: string;
    matricNumber: string;
    membership?: "student" | "staff";
    studentType?: "regular" | "dlc";
    matricVerified?: boolean;
    role: "student" | "finder" | "security" | "admin";
    verified: boolean;
    linkedProviders?: string[];
    features?: { belongings: boolean; recoveryTags: boolean };
    staffWorkspace?: boolean;
    staffRemainingMs?: number;
    university: { id: string; name: string; shortName: string };
  };
}

export interface ApiReport {
  isSample?: boolean;
  moderationDecision?: { reason: string; action: string; at: string };
  appealPending?: boolean;
  _id: string;
  type: ReportType;
  title: string;
  category: ItemCategory;
  publicDescription: string;
  attributes?: { colour?: string; brand?: string; model?: string };
  location: { label: string; latitude?: number; longitude?: number; unknown?: boolean; noticedAt?: string };
  happenedAt: string | null;
  photoKinds?: PhotoKind[];
  timeWindow?: TimeWindow | null;
  resolution?: "self_recovered";
  status: "open" | "matched" | "claimed" | "returned" | "archived" | "rejected";
  imageUrls?: string[];
  reporter?: { _id?: string; id?: string; verified?: boolean } | string | null;
}

export interface ApiMatch {
  reasons?: string[];
  imageCompared?: boolean;
  _id: string;
  lostReport: ApiReport;
  foundReport: ApiReport;
  score: number;
  factors: {
    image: number;
    text: number;
    attributes: number;
    location: number;
    date: number;
  };
  status: "suggested" | "reviewing" | "approved" | "rejected";
}

export type ClaimStatus = "pending" | "approved" | "rejected" | "more_evidence";

export interface ApiClaim {
  id: string;
  status: ClaimStatus;
  createdAt: string;
}

export interface ApiClaimReviewResult {
  id: string;
  status: ClaimStatus;
  reviewedAt: string;
  deskPickup?: boolean;
}

export interface ApiClaimRecord {
  _id: string;
  status: ClaimStatus;
  createdAt: string;
  reviewedAt?: string | null;
  reviewNote?: string;
  match: { _id: string } | string;
}

type ApiAdminReport = Pick<ApiReport, "_id" | "title" | "category" | "publicDescription" | "location" | "happenedAt"> & {
  pickupDesk?: ApiPickupDesk;
  privateDetails?: string;
  reporter?: ApiReport["reporter"];
};

export interface ApiAdminClaim {
  assessment?: { version: string; clueAgreement: string; categoryAgreement: boolean; privateMark?: string; hasAttachment: boolean };
  competing?: { id: string; status: string; privateDetail: string; privateMark?: string }[];
  _id: string;
  privateDetail: string;
  proofUrls?: string[];
  status: ClaimStatus;
  createdAt: string;
  evidenceHistory?: { privateDetail: string; submittedAt: string }[];
  proofCount?: number;
  claimant: {
    fullName: string;
    email: string;
    matricNumber: string;
    verified: boolean;
  };
  match: {
    _id: string;
    score: number;
    lostReport: ApiAdminReport;
    foundReport: ApiAdminReport;
  };
}

type ApiHandoverReport = Pick<ApiReport, "_id" | "title" | "category" | "location"> & {
  reporter?: ApiReport["reporter"];
};

export interface ApiHandover {
  _id: string;
  handoverPoint: string;
  scheduledFor: string;
  finderConfirmedAt: string | null;
  ownerConfirmedAt: string | null;
  completedAt: string | null;
  auditCode: string;
  pickupHours?: string;
  pickupReceivedAt?: string;
  claim: {
    _id: string;
    claimant: { _id?: string; id?: string; fullName?: string } | string;
    match: {
      lostReport: ApiHandoverReport;
      foundReport: ApiHandoverReport;
    };
  };
}

export interface ApiHandoverConfirmation {
  id: string;
  finderConfirmedAt: string | null;
  ownerConfirmedAt: string | null;
  completedAt: string | null;
}

export interface ApiChatPosition {
  _id: string;
  createdAt: string;
}

export interface ApiChatMessage extends ApiChatPosition {
  body: string;
  mine: boolean;
  sender: { label: string; profileId?: string };
}

export interface ApiChatRoom {
  id: CampusRoomId;
  title: string;
  description: string;
  unread: number;
  muted: boolean;
}

export interface ApiChatMeta {
  preferences: ChatPreferences;
  typingCount: number;
  readThrough: ApiChatPosition | null;
  seen: ApiChatPosition | null;
  hasMore: boolean;
  subject?: { id: string; title: string; category: ItemCategory; type: ReportType; images?: string[]; handoverId: string; point: string; deskPickup: boolean; peerRole: string };
}

export type ChatAddress = { kind: "case" | "room"; id: string };

export interface ApiUploadedFile {
  key: string;
  contentType: string;
  size: number;
  publicUrl?: string;
}

export const apiConfigured = webConfig.mode === "app";
export const appleSignInEnabled = process.env.NEXT_PUBLIC_APPLE_SIGN_IN_ENABLED === "true";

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
  if (!base) throw new ApiRequestError("CampusFind account and report services are unavailable.", 503, "API_CONFIGURATION");
  const browser = typeof window !== "undefined";
  const read = ["GET", "HEAD"].includes((options.method || "GET").toUpperCase());
  if (browser && backend.getSnapshot().waiting) {
    const state = await abortable(backend.ensure(), options.signal);
    if (state.waiting) throw availabilityError(state.phase);
  }
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (!read) headers.set("X-CampusFind-Client", "1");
  const send = (includeBearer: boolean) => {
    const requestHeaders = new Headers(headers);
    if (includeBearer && token) requestHeaders.set("Authorization", `Bearer ${token}`);
    return fetchJson(`${base}${path}`, { ...options, credentials: "include", headers: requestHeaders }, mailRequests.has(path) ? 45_000 : undefined);
  };
  const revision = sessionRevision;
  let result;
  try {
    result = await send(true);
  } catch (issue) {
    if (!browser || !(issue instanceof ApiRequestError) || !availabilityCodes.has(issue.code ?? "")) throw issue;
    const recovery = backend.recover();
    if (!read) throw issue;
    const state = await abortable(recovery, options.signal);
    if (state.waiting) throw state.phase === "unavailable" ? issue : availabilityError(state.phase);
    result = await send(true);
  }
  if (allowRefresh && result.response.status === 401 && !noRefreshPaths.has(path) && sessionErrors.has(result.payload?.error?.code)) {
    const refreshed = await abortable(refreshAccess(base, revision), options.signal);
    if (refreshed) {
      if (!read) throw new ApiRequestError("Your session has been restored. Submit this action again.", 401, "SESSION_REFRESHED");
      const retriedRevision = sessionRevision;
      result = await send(false);
      if (browser && sessionRevision === retriedRevision && result.response.status === 401 && sessionErrors.has(result.payload?.error?.code)) {
        // The refresh response may have arrived without the browser retaining its cookie.
        window.dispatchEvent(new Event(sessionExpiredEvent));
      }
    }
  }
  const { response, payload } = result;
  if (!response.ok) {
    const fallback = response.status === 429 ? "Too many requests. Wait a moment and try again."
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

// A successful POST does not prove that this browser accepted the HttpOnly cookie.
async function confirmBrowserSession(expectedId: string) {
  sessionRevision += 1;
  try {
    // Never use an older refresh cookie to confirm a newly issued session.
    const current = await getCurrentSession(undefined, false);
    if (expectedId && current.user.id === expectedId) return current;
    throw new ApiRequestError("The active account changed. Reload before signing in again.", 409, "SESSION_MISMATCH");
  } catch (issue) {
    if (issue instanceof ApiRequestError && issue.code === "SESSION_MISMATCH") throw issue;
    const missing = issue instanceof ApiRequestError && issue.status === 401;
    throw new ApiRequestError(
      missing
        ? "CampusFind could not keep you signed in. Check that this site can save cookies and try again."
        : "We could not confirm your session. Check your connection and sign in again.",
      issue instanceof ApiRequestError ? issue.status : 0,
      "SESSION_UNCONFIRMED",
      issue instanceof ApiRequestError ? issue.requestId : undefined,
    );
  }
}

export async function login(credentials: { email: string; password: string }) {
  await refreshInFlight?.catch(() => false);
  const response = await request<{ data: { user: ApiSession["user"] } }>("/auth/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
  return confirmBrowserSession(response.data.user.id);
}

export interface ApiRegistrationResult {
  verificationRequired: true;
  email: string;
  delivery: "email" | "development_log" | "cooldown";
  localInbox?: boolean;
}

export interface ApiEmailRequestResult {
  accepted: true;
  localInbox?: boolean;
}

export async function register(input: {
  fullName: string;
  email: string;
  matricNumber?: string;
  password: string;
}) {
  const response = await request<{ data: ApiRegistrationResult }>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.data;
}

export async function verifyEmail(input: {
  email: string;
  code: string;
  registration?: { fullName: string; matricNumber?: string; password: string };
}) {
  await refreshInFlight?.catch(() => false);
  const response = await request<{ data: { user: ApiSession["user"] } }>("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return confirmBrowserSession(response.data.user.id);
}

export async function resendEmailVerification(email: string) {
  const response = await request<{ data: ApiEmailRequestResult }>("/auth/resend-verification", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
  return response.data;
}

export async function requestPasswordReset(email: string) {
  const response = await request<{ data: ApiEmailRequestResult }>("/auth/password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
  return response.data;
}

export async function resetPassword(input: { email: string; code: string; password: string }) {
  await request<{ data: { updated: true } }>("/auth/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function startOAuth(provider: "apple") {
  const response = await request<{ data: { url: string } }>(`/auth/oauth/${provider}/start`, { method: "POST", body: "{}" });
  return response.data.url;
}

export async function startOAuthLink(token: string, provider: "apple") {
  const response = await request<{ data: { url: string } }>(`/auth/oauth/${provider}/link`, { method: "POST", body: "{}" }, token);
  return response.data.url;
}

export async function restoreSession(signal: AbortSignal) {
  const response = await request<{ data: { user: ApiSession["user"] } } | null>("/auth/me?optional=true", { signal });
  return response ? { token: "", user: response.data.user } : null;
}

export async function getCurrentSession(signal?: AbortSignal, allowRefresh = true) {
  const response = await request<{ data: { user: ApiSession["user"] } }>("/auth/me", { signal }, undefined, allowRefresh);
  return { token: "", user: response.data.user };
}

export async function getAccountActivity(token: string) {
  const response = await request<{ data: { reports: number; claims: number; returns: number } }>("/auth/me/activity", {}, token);
  return response.data;
}

export async function updateProfileName(token: string, fullName: string) {
  const response = await request<{ data: { fullName: string } }>("/auth/me", {
    method: "PATCH",
    body: JSON.stringify({ fullName }),
  }, token);
  return response.data.fullName;
}

export async function getMyProfile(token: string) {
  return (await request<{ data: ProfileDetails }>("/profiles/me", {}, token)).data;
}

export type CampusProfile = Omit<ProfileDetails, "visibility" | "accent" | "theme">;

export async function getCampusProfile(token: string, id: string) {
  return (await request<{ data: CampusProfile & { isFollowing: boolean } }>(`/profiles/${encodeURIComponent(id)}`, {}, token)).data;
}

export type CampusPerson = Pick<CampusProfile, "fullName" | "avatar" | "photo" | "course" | "career"> & {
  id: string;
  isFollowing: boolean;
};

export type CampusPeopleQuery = { q: string; page: number; scope: CampusMemberScope };

export function listCampusPeople(token: string, { q, page, scope }: CampusPeopleQuery, signal?: AbortSignal) {
  const query = new URLSearchParams({ q, page: String(page), scope });
  return request<{ data: CampusPerson[]; meta: ApiPageMeta }>(`/profiles?${query}`, { signal }, token);
}

export function updateCampusFollow(token: string, id: string, following: boolean) {
  return request<void>(`/profiles/${encodeURIComponent(id)}/follow`, { method: following ? "PUT" : "DELETE" }, token);
}

export function profileBannerUrl(version?: string, id = "me") {
  return version && `${browserApiBase()}/profiles/${encodeURIComponent(id)}/banner?v=${encodeURIComponent(version)}`;
}

export async function saveMyProfile(token: string, form: FormData) {
  return (await request<{ data: ProfileDetails }>("/profiles/me", { method: "PATCH", body: form }, token)).data;
}

export interface AccountDeletionStatus {
  status: "none" | "pending" | "declined";
  requestedAt?: string;
  decidedAt?: string;
}

export interface AccountDeletionEntry {
  id: string;
  fullName: string;
  email: string;
  requestedAt: string;
}

export async function getAccountDeletion(token: string) {
  return (await request<{ data: AccountDeletionStatus }>("/account-deletions/me", {}, token)).data;
}

export async function requestAccountDeletion(token: string) {
  return (await request<{ data: AccountDeletionStatus }>("/account-deletions/me", { method: "POST", body: "{}" }, token)).data;
}

export function cancelAccountDeletion(token: string) {
  return request<void>("/account-deletions/me", { method: "DELETE" }, token);
}

export function listAccountDeletions(token: string, page: number) {
  return request<{ data: AccountDeletionEntry[]; meta: { hasMore: boolean } }>(`/account-deletions?page=${page}`, {}, token);
}

export function decideAccountDeletion(token: string, id: string, status: "approved" | "declined") {
  return request<void>(`/account-deletions/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) }, token);
}

export function changePassword(token: string, input: { currentPassword: string; newPassword: string }) {
  return request<void>("/auth/password/change", {
    method: "POST",
    body: JSON.stringify(input),
  }, token);
}

export async function logout(token?: string, allDevices = false) {
  await refreshInFlight?.catch(() => false);
  await request<void>(allDevices ? "/auth/logout-all" : "/auth/logout", { method: "POST", body: "{}" }, token);
  sessionRevision += 1;
}

export function saveSession(session: ApiSession) {
  try {
    window.localStorage.setItem(sessionStorageKey, JSON.stringify({ user: { id: session.user.id } }));
  } catch { /* Browser cookies still hold the authenticated session. */ }
}

export function readSessionHint(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(sessionStorageKey);
    if (!raw) return null;
    const session = JSON.parse(raw) as { token?: string; user?: { id?: string } };
    if ((!demoEnabled && session.token === "campusfind-demo-session") || typeof session.user?.id !== "string") {
      removeSession();
      return null;
    }
    if (session.token !== undefined || Object.keys(session.user).length !== 1) {
      window.localStorage.setItem(sessionStorageKey, JSON.stringify({ user: { id: session.user.id } }));
    }
    return session.user.id;
  } catch {
    return null;
  }
}

export function removeSession() {
  try { window.localStorage.removeItem(sessionStorageKey); } catch { /* Storage can be disabled. */ }
}

export interface ApiPageMeta {
  page: number;
  limit: number;
  total: number;
}

export async function searchReports(input: {
  landmark?: string; status?: string; from?: string; until?: string;
  q?: string;
  type?: ReportType;
  category?: ItemCategory;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
} = {}) {
  const query = new URLSearchParams();
  const { signal, ...queryInput } = input;
  if (queryInput.q?.trim()) query.set("q", queryInput.q.trim());
  for (const key of ["landmark", "status", "from", "until"] as const) if (queryInput[key]) query.set(key, queryInput[key]);
  if (queryInput.type) query.set("type", queryInput.type);
  if (queryInput.category) query.set("category", queryInput.category);
  query.set("page", String(queryInput.page || 1));
  query.set("limit", String(queryInput.limit || 18));
  return request<{ data: ApiReport[]; meta: ApiPageMeta }>(`/reports?${query.toString()}`, { signal });
}

export interface ManagedReport {
  id: string;
  type: ApiReport["type"];
  title: string;
  category: ApiReport["category"];
  publicDescription: string;
  attributes?: { colour?: string; brand?: string; model?: string };
  privateDetails?: string;
  location: ApiReport["location"];
  happenedAt: string | null;
  timeWindow?: TimeWindow | null;
  photos: { key?: string; url: string; kind?: PhotoKind }[];
  consentImageAnalysis: boolean;
  revision: number;
  editable: boolean;
}

export async function getManagedReport(token: string, id: string) {
  const response = await request<{ data: ManagedReport }>("/reports/" + encodeURIComponent(id) + "/manage", {}, token);
  return response.data;
}

export async function updateReport(token: string, id: string, input: Partial<Pick<ManagedReport,
  "title" | "category" | "publicDescription" | "attributes" | "privateDetails" | "location" | "happenedAt" | "timeWindow" | "consentImageAnalysis">>
  & { revision: number; imageKeys?: string[]; retainedPhotoUrls?: string[]; photoKinds?: PhotoKind[] }) {
  const response = await request<{ data: ApiReport }>("/reports/" + encodeURIComponent(id), {
    method: "PATCH", body: JSON.stringify(input),
  }, token);
  return response.data;
}

export async function listCampusLandmarks(signal?: AbortSignal, handover?: boolean) {
  const suffix = handover ? "?handover=true" : "";
  const response = await request<{ data: import("@/server/src/config/campus-landmarks").CampusLandmark[] }>(`/landmarks${suffix}`, { signal });
  return response.data;
}

export async function listMyReports(token: string, input: { trash?: boolean; status?: ApiReport["status"]; category?: ItemCategory; type?: ReportType; active?: boolean; page?: number; limit?: number } = {}) {
  const query = new URLSearchParams();
  if (input.status) query.set("status", input.status);
  if (input.category) query.set("category", input.category);
  if (input.type) query.set("type", input.type);
  if (input.active) query.set("active", "true");
  if (input.trash) query.set("trash", "true");
  query.set("page", String(input.page || 1));
  query.set("limit", String(input.limit || 25));
  return request<{ data: ApiReport[]; meta: ApiPageMeta }>(`/reports/mine?${query.toString()}`, {}, token);
}

export async function resolveReport(token: string, reportId: string, reason?: "self_recovered") {
  const response = await request<{ data: { id: string; status: ApiReport["status"] } }>(`/reports/${encodeURIComponent(reportId)}/resolve`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  }, token);
  return response.data;
}

export async function deleteReport(token: string, reportId: string) {
  await request<void>(`/reports/${encodeURIComponent(reportId)}`, { method: "DELETE" }, token);
}

export async function restoreReport(token: string, id: string) {
  await request<void>("/reports/" + encodeURIComponent(id) + "/restore", { method: "POST" }, token);
}

export async function permanentlyDeleteReport(token: string, id: string) {
  await request<void>("/reports/" + encodeURIComponent(id) + "/permanent", { method: "DELETE" }, token);
}

export async function publishReport(
  token: string,
  input: {
    type: ReportType;
    title: string;
    category: ItemCategory;
    publicDescription: string;
    attributes?: { colour?: string; brand?: string; model?: string };
    privateDetails?: string;
    consentImageAnalysis?: boolean;
    location: ApiReport["location"];
    happenedAt: string | null;
    timeWindow?: TimeWindow;
    photoKinds?: PhotoKind[];
    imageKeys: string[];
    belongingId?: string;
    submissionId?: string;
  },
) {
  const response = await request<{ data: ApiReport; meta: { matchesCreated: number; replayed?: boolean } }>(
    "/reports",
    { method: "POST", body: JSON.stringify(input) },
    token,
  );
  return response;
}

type UploadPurpose = "report-media" | "claim-evidence" | "status-media" | "belonging-photo" | "belonging-proof";

export async function uploadFile(token: string, file: File, purpose: UploadPurpose) {
  const form = new FormData();
  const image = purpose === "claim-evidence" || purpose === "belonging-proof" ? file : await prepareImageForUpload(file, purpose === "status-media" ? 1200 : 1800);
  form.append("file", image);
  form.append("purpose", purpose);
  const payload = await request<{ data: ApiUploadedFile }>("/uploads", { method: "POST", body: form }, token);
  if (!payload?.data?.key) throw new Error("The file upload did not return a valid result.");
  return payload.data as ApiUploadedFile;
}

export async function releaseUpload(token: string, key: string, purpose: UploadPurpose) {
  await request<void>("/uploads/release", {
    method: "POST",
    body: JSON.stringify({ key, purpose }),
  }, token);
}

export async function listMyMatches(token: string, signal?: AbortSignal) {
  const response = await request<{ data: ApiMatch[] }>("/matches/my", { signal }, token);
  return response.data;
}

export async function getMatch(token: string, matchId: string) {
  const response = await request<{ data: ApiMatch }>(`/matches/${encodeURIComponent(matchId)}`, {}, token);
  return response.data;
}

export async function compareReportsForClaim(token: string, lostId: string, foundId: string) {
  const { data } = await request<{ data: { id: string } }>("/matches/compare", { method: "POST", body: JSON.stringify({ lostId, foundId }) }, token);
  return getMatch(token, data.id);
}

export async function dismissMatch(token: string, matchId: string, reason?: MatchFeedbackReason) {
  const response = await request<{ data: { id: string; status: ApiMatch["status"] } }>(
    `/matches/${encodeURIComponent(matchId)}/dismiss`,
    { method: "POST", body: JSON.stringify({ reason }) },
    token,
  );
  return response.data;
}

export async function submitClaim(token: string, input: { matchId: string; privateMark?: string; privateDetail: string; proofKeys?: string[] }) {
  const response = await request<{ data: ApiClaim }>("/claims", {
    method: "POST",
    body: JSON.stringify(input),
  }, token);
  return response.data;
}

export async function getClaimEvidenceUrl(token: string, claimId: string, index: number) {
  const response = await request<{ data: { url: string; expiresInSeconds: number } }>(
    `/admin/claims/${encodeURIComponent(claimId)}/evidence/${index}`,
    {},
    token,
  );
  return response.data;
}

export async function listMyClaims(token: string, page = 1) {
  const response = await request<{ data: ApiClaimRecord[] }>(`/claims/my?page=${page}&limit=25`, {}, token);
  return response.data;
}

export async function getMyClaim(token: string, claimId: string) {
  const response = await request<{ data: ApiClaimRecord }>(`/claims/${encodeURIComponent(claimId)}`, {}, token);
  return response.data;
}

export async function getMyClaimForMatch(token: string, matchId: string) {
  const response = await request<{ data: ApiClaimRecord | null }>(`/claims/match/${encodeURIComponent(matchId)}`, {}, token);
  return response.data;
}

export async function listAdminClaims(token: string, page = 1) {
  return request<{ data: ApiAdminClaim[]; meta: ApiPageMeta }>(`/admin/claims?page=${page}&limit=25`, {}, token);
}

export async function reviewClaim(
  token: string,
  claimId: string,
  input: {
    status: Exclude<ClaimStatus, "pending">;
    reviewNote: string;
    handoverPoint?: string;
    scheduledFor?: string;
  },
) {
  const response = await request<{ data: ApiClaimReviewResult }>(`/admin/claims/${encodeURIComponent(claimId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  }, token);
  return response.data;
}

export async function listMyHandovers(token: string) {
  const response = await request<{ data: ApiHandover[] }>("/handovers/my?page=1&limit=50", {}, token);
  return response.data;
}

export async function getMyHandover(token: string, handoverId: string) {
  const response = await request<{ data: ApiHandover }>(`/handovers/${encodeURIComponent(handoverId)}`, {}, token);
  return response.data;
}

export async function confirmHandover(token: string, handoverId: string, party: "finder" | "owner") {
  const response = await request<{ data: ApiHandoverConfirmation }>(`/handovers/${encodeURIComponent(handoverId)}/confirm`, {
    method: "PATCH",
    body: JSON.stringify({ party }),
  }, token);
  return response.data;
}

export type PickupStage = "held" | "intake" | "collected";
export interface ApiPickupDesk { location: string; hours: string; receivedAt: string }
export interface ApiStaffPickup {
  id: string;
  title: string;
  category: ItemCategory;
  reportedAt: string;
  reportedLocation?: string;
  pickupDesk?: ApiPickupDesk;
  handover?: { id: string; reference: string; completedAt?: string | null };
}

export function listStaffPickups(token: string, stage: PickupStage, q: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ stage, q, page: String(page) });
  return request<{ data: ApiStaffPickup[]; meta: ApiPageMeta }>(`/pickups/staff?${params}`, { signal }, token);
}

export function receiveDeskItem(token: string, id: string, input: Pick<ApiPickupDesk, "location" | "hours">) {
  return request<{ data: ApiPickupDesk }>(`/pickups/${encodeURIComponent(id)}/intake`, { method: "POST", body: JSON.stringify(input) }, token);
}

export function generatePickupCode(token: string, id: string) {
  return request<{ data: { code: string; expiresAt: string } }>(`/pickups/${encodeURIComponent(id)}/code`, { method: "POST", body: "{}" }, token);
}

export function collectDeskItem(token: string, id: string, code: string) {
  return request<{ data: { completedAt: string } }>(`/pickups/${encodeURIComponent(id)}/collect`, { method: "POST", body: JSON.stringify({ code }) }, token);
}

function chatPath({ kind, id }: ChatAddress) {
  return (kind === "case" ? "/chats/" : "/chat-rooms/") + encodeURIComponent(id);
}

export function chatEvents(address: ChatAddress) {
  return new EventSource(browserApiBase() + chatPath(address) + "/events", { withCredentials: true });
}

export function listChatMessages(token: string, address: ChatAddress, before?: ApiChatPosition, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "50", ...(before && { before: before.createdAt, beforeId: before._id }) });
  return request<{ data: ApiChatMessage[]; meta: ApiChatMeta }>(chatPath(address) + "/messages?" + query, { signal }, token);
}

export function sendChatMessage(token: string, address: ChatAddress, input: { body: string; clientMessageId: string }) {
  return request<{ data: ApiChatMessage }>(chatPath(address) + "/messages", { method: "POST", body: JSON.stringify(input) }, token);
}

export function saveChatPreferences(token: string, address: ChatAddress, preferences: Partial<ChatPreferences>) {
  return request<{ data: ChatPreferences }>(chatPath(address) + "/preferences", { method: "PATCH", body: JSON.stringify(preferences) }, token);
}

export function setChatTyping(token: string, address: ChatAddress, active: boolean) {
  return request<void>(chatPath(address) + "/typing", { method: "PUT", body: JSON.stringify({ active }) }, token);
}

export function markChatRead(token: string, address: ChatAddress, messageId: string) {
  return request<void>(chatPath(address) + "/read", { method: "PUT", body: JSON.stringify({ messageId }) }, token);
}

export function listCampusRooms(token: string, signal?: AbortSignal) {
  return request<{ data: ApiChatRoom[] }>("/chat-rooms", { signal }, token);
}

export function reportRoomMessage(token: string, roomId: string, messageId: string, reason: ApiForumFlag["reason"]) {
  return request<void>(chatPath({ kind: "room", id: roomId }) + "/messages/" + encodeURIComponent(messageId) + "/report",
    { method: "POST", body: JSON.stringify({ reason }) }, token);
}


export interface ApiNotification {
  _id: string;
  kind: "lost" | "found" | "match" | "claim" | "handover" | "chat" | "forum" | "system";
  title: string;
  message: string;
  actionPath?: string;
  watched?: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface ReportWatchInput {
  q: string;
  landmark: string;
  category?: ItemCategory;
  type: "all" | "lost" | "found";
}

export interface ApiReportWatch extends ReportWatchInput { id: string }

export function listReportWatches(token: string, signal?: AbortSignal) {
  return request<{ data: ApiReportWatch[] }>("/report-watches", { signal }, token);
}

export function saveReportWatch(token: string, input: ReportWatchInput) {
  return request<{ data: ApiReportWatch }>("/report-watches", { method: "POST", body: JSON.stringify(input) }, token);
}

export function removeReportWatch(token: string, id: string) {
  return request<void>(`/report-watches/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
}

export interface ApiForumTopic {
  _id: string;
  slug: string;
  title: string;
  description: string;
  kind: "fun" | "studies";
  position: number;
  threadCount?: number;
}

export interface ApiForumAuthor {
  _id: string;
  fullName: string;
  role?: string;
}

export interface ApiForumThread {
  _id: string;
  topic: ApiForumTopic | string;
  author: ApiForumAuthor | string | null;
  title: string;
  body: string;
  status: "open" | "locked" | "hidden";
  replyCount: number;
  createdAt: string;
  lastActivityAt: string;
}

export interface ApiForumReply {
  _id: string;
  thread: string;
  author: ApiForumAuthor | string | null;
  body: string;
  status: "visible" | "hidden";
  createdAt: string;
}

export interface ApiForumThreadDetail {
  thread: ApiForumThread;
  replies: ApiForumReply[];
}

export interface ApiForumFlag {
  _id: string;
  targetType: "thread" | "reply" | "status" | "room_message";
  targetId: string;
  reporter: { fullName: string; email?: string } | string;
  reason: "spam" | "harassment" | "personal_information" | "unsafe" | "other";
  details?: string;
  createdAt: string;
  target: (ApiForumThread | ApiForumReply | Pick<ApiCampusStatus, "id" | "body" | "hasPhoto"> | { id: string; body: string; room: CampusRoomId }) | null;
}

export async function listForumTopics(token: string, signal?: AbortSignal) {
  const response = await request<{ data: ApiForumTopic[] }>("/forum/topics", { signal }, token);
  return response.data;
}

export const forumPageSize = 12;

export function listForumThreads(token: string, { slug, page = 1, signal }: { slug?: string; page?: number; signal?: AbortSignal } = {}) {
  const path = slug ? `/forum/topics/${encodeURIComponent(slug)}/threads` : "/forum/threads";
  return request<{ data: ApiForumThread[]; meta: ApiPageMeta }>(`${path}?page=${page}&limit=${forumPageSize}`, { signal }, token);
}

export function getForumThread(token: string, threadId: string, page = 1, signal?: AbortSignal) {
  return request<{ data: ApiForumThreadDetail; meta: ApiPageMeta }>(
    `/forum/threads/${encodeURIComponent(threadId)}?page=${page}`, { signal }, token,
  );
}

export async function createForumThread(token: string, slug: string, input: { title: string; body: string }) {
  const response = await request<{ data: ApiForumThread }>(`/forum/topics/${encodeURIComponent(slug)}/threads`, {
    method: "POST",
    body: JSON.stringify(input),
  }, token);
  return response.data;
}

export async function replyToForumThread(token: string, threadId: string, body: string) {
  const response = await request<{ data: ApiForumReply }>(`/forum/threads/${encodeURIComponent(threadId)}/replies`, {
    method: "POST",
    body: JSON.stringify({ body }),
  }, token);
  return response.data;
}

export async function flagForumContent(token: string, targetType: Exclude<ApiForumFlag["targetType"], "room_message">, targetId: string, input: { reason: ApiForumFlag["reason"]; details?: string }) {
  const route = { thread: "/forum/threads", reply: "/forum/replies", status: "/statuses" }[targetType];
  const response = await request<{ data: { id: string; status: string } }>(`${route}/${encodeURIComponent(targetId)}/flags`, {
    method: "POST",
    body: JSON.stringify(input),
  }, token);
  return response.data;
}

export interface StatusMember {
  id: string;
  name: string;
  profileAvailable: boolean;
}

export interface ApiCampusStatus {
  id: string;
  body: string;
  tone: StatusTone;
  hasPhoto: boolean;
  studyGroupId?: string;
  author: StatusMember;
  createdAt: string;
  expiresAt: string;
  reactionCount?: number;
}

export interface ApiStatusDetail extends ApiCampusStatus {
  reactions: Partial<Record<StatusReaction, number>>;
  myReaction: StatusReaction | null;
  recentReactions?: { member: StatusMember; reaction: StatusReaction }[];
}

export function listCampusStatuses(token: string, page: number, scope: CampusMemberScope, signal?: AbortSignal) {
  return request<{ data: ApiCampusStatus[]; meta: ApiPageMeta }>(`/statuses?page=${page}&scope=${scope}`, { signal }, token);
}

export function getCampusStatus(token: string, id: string, signal?: AbortSignal) {
  return request<{ data: ApiStatusDetail }>(`/statuses/${encodeURIComponent(id)}`, { signal }, token);
}

export function statusPhotoUrl(id: string) {
  return `${browserApiBase()}/statuses/${encodeURIComponent(id)}/photo`;
}

export function publishCampusStatus(token: string, input: { submissionId: string; body: string; tone: StatusTone; imageKey?: string; studyGroupId?: string }) {
  return request<{ data: { id: string; expiresAt: string } }>("/statuses", { method: "POST", body: JSON.stringify(input) }, token);
}

export interface StudyGroupMeeting {
  title: string;
  course: string;
  location: string;
  scheduledFor: string;
  capacity: number | null;
}

export interface ApiStudyGroup extends StudyGroupMeeting {
  id: string;
  participants: number;
  isOrganizer: boolean;
  joined: boolean;
  cancelledAt: string | null;
  revision: number;
}

export function listStudyGroups(token: string, page: number, mine: boolean, signal?: AbortSignal) {
  return request<{ data: ApiStudyGroup[]; meta: ApiPageMeta }>(`/study-groups?page=${page}&mine=${mine}`, { signal }, token);
}

export async function getStudyGroup(token: string, id: string, signal?: AbortSignal) {
  return (await request<{ data: ApiStudyGroup }>(`/study-groups/${encodeURIComponent(id)}`, { signal }, token)).data;
}

export async function createStudyGroup(token: string, input: StudyGroupMeeting & { submissionId: string }) {
  return (await request<{ data: ApiStudyGroup }>("/study-groups", { method: "POST", body: JSON.stringify(input) }, token)).data;
}

export async function changeStudyGroup(token: string, id: string, input: { action: "cancel"; revision: number } | (StudyGroupMeeting & { action: "edit"; revision: number })) {
  return (await request<{ data: ApiStudyGroup }>(`/study-groups/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }, token)).data;
}

export async function setStudyGroupMembership(token: string, id: string, joined: boolean) {
  return (await request<{ data: ApiStudyGroup }>(`/study-groups/${encodeURIComponent(id)}/membership`, { method: "PUT", body: JSON.stringify({ joined }) }, token)).data;
}

export interface StudyDay { day: string; minutes: Record<StudyActivity, number> }
export interface StudyEntry { id: string; activity: StudyActivity; minutes: number; note: string; day: string }
export interface StudyTracker { goal: number; today: string; week: StudyDay[]; recent: StudyEntry[] }

export async function getStudyTracker(token: string, signal?: AbortSignal) {
  return (await request<{ data: StudyTracker }>("/study-tracker", { signal }, token)).data;
}

export function saveStudyGoal(token: string, goal: number) {
  return request<void>("/study-tracker/goal", { method: "PATCH", body: JSON.stringify({ goal }) }, token);
}

export function logStudySession(token: string, input: Omit<StudyEntry, "id"> & { submissionId: string }) {
  return request<void>("/study-tracker/sessions", { method: "POST", body: JSON.stringify(input) }, token);
}

export function removeStudySession(token: string, id: string) {
  return request<void>(`/study-tracker/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
}

export function reactToCampusStatus(token: string, id: string, reaction: StatusReaction | null) {
  return request<void>(`/statuses/${encodeURIComponent(id)}/reaction`, { method: "PUT", body: JSON.stringify({ reaction }) }, token);
}

export function deleteCampusStatus(token: string, id: string) {
  return request<void>(`/statuses/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
}

export async function listAdminForumFlags(token: string) {
  const response = await request<{ data: ApiForumFlag[] }>("/admin/forum-flags", {}, token);
  return response.data;
}

export async function reviewAdminForumFlag(token: string, flagId: string, input: { action: "dismiss" | "hide" | "lock"; reviewNote: string }) {
  const response = await request<{ data: { id: string; status: string; action: string } }>(`/admin/forum-flags/${encodeURIComponent(flagId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  }, token);
  return response.data;
}

export function listNotifications(token: string, page = 1, kind = "all") {
  return request<{ data: ApiNotification[]; meta: ApiPageMeta & { unread: number; chime?: { personal: string; reports: string } } }>(`/notifications?page=${page}&kind=${encodeURIComponent(kind)}`, {}, token);
}

export interface RecoveryCase {
  discoveryDate?: string;
  foundReportedAt?: string;
  id: string;
  title: string;
  role: "owner" | "finder";
  score: number;
  matchStatus: "suggested" | "reviewing" | "approved" | "rejected";
  matchedAt: string;
  stage: "match" | "review" | "more_evidence" | "handover" | "returned" | "closed";
  action: "match" | "claim" | "handover";
  needsAttention: boolean;
  claim?: { id?: string; status: "pending" | "more_evidence" | "approved" | "rejected"; submittedAt: string; reviewedAt?: string | null };
  handover?: {
    id: string; scheduledFor: string; point: string; pickupHours?: string | null;
    arrangedAt?: string; receivedAt?: string | null; confirmedAt?: string | null; completedAt?: string | null;
  };
}

export type NextRecoveryAction = { id: string; title: string; kind: "match" | "evidence" | "handover" };

export async function getNextRecoveryAction(token: string) {
  return (await request<{ data: { next: NextRecoveryAction | null } }>("/cases/attention?detail=true", {}, token)).data.next;
}

export function listRecoveryCases(token: string, page: number, limit = 10, reportId?: string) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (reportId) query.set("reportId", reportId);
  return request<{ data: RecoveryCase[]; meta: ApiPageMeta }>(`/cases/mine?${query}`, {}, token);
}

export async function getCaseAttention(token: string) {
  return (await request<{ data: { needsAttention: boolean } }>("/cases/attention", {}, token)).data.needsAttention;
}

export type AlertPreferences = Record<"lost" | "found" | "match" | "claim" | "handover" | "chat" | "forum", boolean>;

export async function getAlertPreferences(token: string) {
  const response = await request<{ data: { preferences: AlertPreferences; pushPublicKey: string | null; deviceEnabled: boolean } }>("/notifications/preferences", {}, token);
  return response.data;
}

export async function saveAlertPreferences(token: string, preferences: Partial<AlertPreferences>) {
  const response = await request<{ data: AlertPreferences }>("/notifications/preferences", {
    method: "PATCH", body: JSON.stringify(preferences),
  }, token);
  return response.data;
}

export function enableDeviceAlerts(token: string, subscription: PushSubscriptionJSON) {
  return request<void>("/notifications/push-subscriptions", { method: "POST", body: JSON.stringify(subscription) }, token);
}

export function disableDeviceAlerts(token: string) {
  return request<void>("/notifications/push-subscriptions", { method: "DELETE" }, token);
}

export async function markNotificationRead(token: string, notificationId: string) {
  await request<void>(`/notifications/${encodeURIComponent(notificationId)}/read`, { method: "PATCH" }, token);
}

export async function markAllNotificationsRead(token: string) {
  await request<void>("/notifications/read-all", { method: "PATCH" }, token);
}

export type ReportReviewQueue = "flagged" | "appealed" | "overdue" | "reviewed" | "delivery";
export type ReportReviewAction = "flag" | "appeal" | "reject" | "restore" | "dismiss";
export interface ReviewEntry { _id: string; title: string; status: string; moderationHistory?: { actor: string; at: string; action: string; reason: string; previous: string; next: string }[] }
export async function reportReviewQueue(token: string, queue: ReportReviewQueue, page: number) {
  return (await request<{ data: ReviewEntry[] }>("/report-moderation?queue=" + queue + "&page=" + page, {}, token)).data;
}
export function actOnReport(token: string, id: string, action: ReportReviewAction, reason: string) {
  return request<void>("/report-moderation/" + encodeURIComponent(id), { method: "POST", body: JSON.stringify({ action, reason }) }, token);
}

export interface ApiAuditEvent {
  _id: string;
  actor?: { _id?: string; fullName?: string; email?: string; role?: string } | string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export function listAdminAudit(token: string, page = 1, action?: string) {
  const query = new URLSearchParams({ page: String(page), limit: "30" });
  if (action) query.set("action", action);
  return request<{ data: ApiAuditEvent[]; meta: ApiPageMeta }>(`/admin/audit?${query.toString()}`, {}, token);
}

export interface RecoveryOverview {
  lostReportsPublished: number;
  handoversCompleted: number;
  timedHandovers: number;
  medianReportToReturnMinutes: number | null;
  pending: number;
  selfRecovered: number;
  daily: { date: string; lost: number; returned: number }[];
  cohort?: { eligible: number; recovered: number; followUpDays: number; from: string; until: string };
  stations?: { id: string; name: string }[];
}

export function getRecoveryOverview(token: string, days: number, signal: AbortSignal) {
  return request<{ data: RecoveryOverview }>("/admin/overview?days=" + days, { signal }, token);
}

export interface MatchQualitySummary {
  delivery?: {
    from: string; firstAt: string; until: string;
    uploadSucceeded: number; uploadFailed: number; mailAccepted: number; mailFailed: number;
  } | null;
  days: number;
  confirmedReturns: number;
  dismissals: number;
  reasons: { reason: MatchFeedbackReason; count: number }[];
  photoComparisons: { version: string; outcome: "returned" | "dismissed"; pairs: number; meanScore: number }[];
}

export function getMatchQuality(token: string, signal: AbortSignal, days = 30) {
  return request<{ data: MatchQualitySummary }>("/admin/match-quality?days=" + days, { signal }, token);
}

export type StaffAppointment = Pick<ApiHandover, "_id" | "handoverPoint" | "scheduledFor" | "completedAt"> & { title: string };

export function getStaffAgenda(token: string, day: string, signal: AbortSignal) {
  return request<{ data: StaffAppointment[] }>("/admin/handover-agenda?day=" + encodeURIComponent(day), { signal }, token);
}

export function getMyAgenda(token: string, day: string, page: number, signal: AbortSignal) {
  const query = new URLSearchParams({ day, page: String(page), limit: "25" });
  return request<{ data: ApiHandover[]; meta: ApiPageMeta }>("/handovers/my?" + query, { signal }, token);
}

export function getReportOwnership(token: string, id: string, signal: AbortSignal) {
  return request<{ data: boolean }>("/reports/" + encodeURIComponent(id) + "/ownership", { signal }, token);
}

export async function getPublicReport(id: string, signal?: AbortSignal) {
  return (await request<{ data: ApiReport }>("/reports/" + encodeURIComponent(id), { signal })).data;
}

export interface BelongingInput {
  title: string;
  category: ItemCategory;
  brand?: string;
  model?: string;
  colour?: string;
  distinguishingFeatures?: string;
  serialNumber?: string;
  photoKey?: string | null;
  proofKey?: string | null;
}

export interface ApiBelonging extends Omit<BelongingInput, "photoKey" | "proofKey"> {
  _id: string;
  createdAt: string;
  recoveredAt?: string;
  hasPhoto: boolean;
  hasProof: boolean;
  tag?: string;
  history: { id: string; title: string; status: ApiReport["status"]; createdAt: string }[];
}

export async function listBelongings(token: string, signal?: AbortSignal) {
  return (await request<{ data: ApiBelonging[] }>("/belongings", { signal }, token)).data;
}

export async function saveBelonging(token: string, input: BelongingInput, id?: string) {
  await request(id ? "/belongings/" + encodeURIComponent(id) : "/belongings", {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(input),
  }, token);
}

export async function changeBelonging(token: string, id: string, action: "remove" | "recovered" | "new-tag" | "remove-tag") {
  const base = "/belongings/" + encodeURIComponent(id);
  const path = action === "recovered" ? base + "/recovered" : action === "remove" ? base : base + "/tag";
  await request(path, { method: action === "remove" || action === "remove-tag" ? "DELETE" : "POST" }, token);
}

export async function getBelongingFile(token: string, id: string, kind: "photo" | "proof") {
  return (await request<{ data: { url: string } }>(`/belongings/${encodeURIComponent(id)}/file?kind=${kind}`, {}, token)).data.url;
}

export async function checkRecoveryTag(tag: string, signal?: AbortSignal) {
  await request("/recovery-tags/" + encodeURIComponent(tag), { signal });
}

export async function getReportingStation(id: string, signal?: AbortSignal) {
  return (await request<{ data: { id: string; name: string } }>("/landmarks/stations/" + encodeURIComponent(id), { signal })).data;
}

export async function notifyTagOwner(tag: string) {
  await request("/recovery-tags/" + encodeURIComponent(tag) + "/notify", { method: "POST" });
}
