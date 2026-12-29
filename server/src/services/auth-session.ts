import { createHash, randomBytes } from "node:crypto";
import type { Types } from "mongoose";
import type { Request, Response } from "express";
import { AppError } from "../lib/errors.js";
import { PushDevice } from "../models/push-device.js";
import { UserSession } from "../models/user-session.js";
import { User } from "../models/user.js";
import { env } from "../config/env.js";
import { memberIdentity } from "../config/campus.js";
import { signAccessToken } from "./jwt.js";

const accessCookie = "campusfind_access";
const refreshCookie = "campusfind_refresh";
const refreshDays = 30;

export function studentAccessPaused(until?: Date) {
  return env.FEATURE_STAFF_ACCESS && env.FEATURE_STUDENT_REVIEW && !!until && until.getTime() > Date.now();
}

function cookieValue(request: Request, name: string) {
  const raw = request.header("cookie") || "";
  const entry = raw.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!entry) return null;
  try { return decodeURIComponent(entry.slice(name.length + 1)); } catch { return null; }
}

function cookieOptions(path: string, maxAge: number, sameSite = env.AUTH_COOKIE_SAME_SITE) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    path,
    maxAge,
  } as const;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function getCookie(request: Request, name: string) {
  return cookieValue(request, name);
}

export function setOAuthStateCookie(response: Response, provider: "apple", state: string) {
  response.cookie(`campusfind_oauth_${provider}`, state, cookieOptions("/api/auth/oauth", 10 * 60 * 1000, "none"));
}

export function clearOAuthStateCookie(response: Response, provider: "apple") {
  response.clearCookie(`campusfind_oauth_${provider}`, cookieOptions("/api/auth/oauth", 0, "none"));
}

function setSessionCookies(response: Response, userId: string, universityId: string, sessionId: string, refreshToken: string) {
  const accessToken = signAccessToken({ sub: userId, universityId, sid: sessionId });
  response.cookie(accessCookie, accessToken, cookieOptions("/", 15 * 60 * 1000));
  response.cookie(refreshCookie, refreshToken, cookieOptions("/api/auth", refreshDays * 86_400_000));
  return accessToken;
}

export async function createLoginSession(user: { id: string; universityId: string }, response: Response,
  elevation?: { previous: string; proof: { staffGrant: string; staffVersion: number; staffUntil: Date } }) {
  const refreshToken = randomBytes(48).toString("base64url");
  const session = await UserSession.create({
    ...elevation?.proof,
    user: user.id,
    refreshTokenHash: hash(refreshToken),
    expiresAt: new Date(Date.now() + refreshDays * 86_400_000),
  });
  if (elevation) {
    await PushDevice.updateMany({ user: user.id, session: elevation.previous }, { session: session._id });
  }
  return setSessionCookies(response, user.id, user.universityId, session.id, refreshToken);
}

// An absent access cookie can still belong to a live refresh session.
export async function hasLiveRefresh(request: Request) {
  const token = cookieValue(request, refreshCookie);
  if (!token) return false;
  return Boolean(await UserSession.exists({
    refreshTokenHash: hash(token), revokedAt: null, expiresAt: { $gt: new Date() },
  }));
}

export async function rotateLoginSession(request: Request, response: Response) {
  const refreshToken = cookieValue(request, refreshCookie);
  if (!refreshToken) throw new AppError(401, "Sign in to continue.", "AUTH_REQUIRED");
  const refreshTokenHash = hash(refreshToken);
  const session = await UserSession.findOne({ refreshTokenHash, revokedAt: null, expiresAt: { $gt: new Date() } });
  if (!session) throw new AppError(401, "Your session has expired. Please sign in again.", "INVALID_REFRESH_TOKEN");
  const user = await User.findById(session.user).select("+restriction")
    .populate<{ university: { _id: Types.ObjectId; active: boolean; shortName: string } | null }>("university", "_id shortName active");
  if (!user || user.suspendedAt || !user.verified || studentAccessPaused(user.restriction?.until)) {
    throw new AppError(401, "This account cannot continue its session.", "ACCOUNT_UNAVAILABLE");
  }
  if (user.role === "student" || user.role === "finder") memberIdentity(user.email);
  const { university } = user;
  if (!university || university.shortName !== env.CAMPUS_SHORT_NAME) throw new AppError(403, "Use your institution’s workspace.", "UNIVERSITY_OUT_OF_SCOPE");
  if (!university.active) throw new AppError(403, "This university workspace is inactive.", "UNIVERSITY_INACTIVE");
  const nextRefresh = randomBytes(48).toString("base64url");
  const now = new Date();
  const changed = await UserSession.updateOne(
    { _id: session._id, refreshTokenHash, revokedAt: null, expiresAt: { $gt: now } },
    { refreshTokenHash: hash(nextRefresh), lastUsedAt: now, expiresAt: new Date(now.getTime() + refreshDays * 86_400_000) },
  );
  if (!changed.modifiedCount) throw new AppError(401, "This session has already been refreshed.", "REFRESH_TOKEN_REUSED");
  return setSessionCookies(response, user.id, university._id.toString(), session.id, nextRefresh);
}

export async function revokeAccountSessions(user: string | Types.ObjectId) {
  const now = new Date();
  await UserSession.updateMany({ user, revokedAt: null }, { revokedAt: now, expiresAt: now });
  await PushDevice.deleteMany({ user });
}

export function clearLoginCookies(response: Response) {
  response.clearCookie(accessCookie, cookieOptions("/", 0));
  response.clearCookie(refreshCookie, cookieOptions("/api/auth", 0));
}

export async function revokeLoginSession(request: Request, response: Response) {
  const refreshToken = cookieValue(request, refreshCookie);
  if (refreshToken) {
    const now = new Date();
    const session = await UserSession.findOneAndUpdate(
      { refreshTokenHash: hash(refreshToken), revokedAt: null },
      { revokedAt: now, expiresAt: now },
    ).select("_id").lean();
    if (session) await PushDevice.deleteMany({ session: session._id });
  }
  clearLoginCookies(response);
}

export function accessTokenFromRequest(request: Request) {
  const authorization = request.header("authorization");
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
  return bearer || cookieValue(request, accessCookie);
}

export function isCookieAuthenticated(request: Request) {
  return Boolean(cookieValue(request, accessCookie) || cookieValue(request, refreshCookie));
}

export function assertClientOrigin(request: Request) {
  const allowed = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim());
  const origin = request.header("origin");
  if (origin && !allowed.includes(origin)) {
    throw new AppError(403, "This site is not configured for CampusFind sign-in. Open the approved campus site.", "CLIENT_ORIGIN_DENIED");
  }
}

export function assertCookieMutationIsSameSite(request: Request) {
  if (!isCookieAuthenticated(request) || ["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  assertClientOrigin(request);
  if (!request.header("origin") || request.header("x-campusfind-client") !== "1") {
    throw new AppError(403, "This request could not be verified as a CampusFind action.", "CSRF_CHECK_FAILED");
  }
}
