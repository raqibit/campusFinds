import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { OAuthAttempt } from "../models/oauth-attempt.js";
import { User } from "../models/user.js";
import { activeCampusUniversity } from "../services/campus-workspace.js";
import {
  assertClientOrigin, clearOAuthStateCookie, createLoginSession, getCookie,
  setOAuthStateCookie, studentAccessPaused,
} from "../services/auth-session.js";
import { exchangeOAuthCode, providerAuthorizationUrl, verifyProviderIdToken } from "../services/oauth.js";

const providerSchema = z.enum(["apple"]);

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function begin(request: Request, response: Response, linkUser?: string) {
  assertClientOrigin(request);
  const provider = providerSchema.parse(request.params.provider);
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  // Check provider configuration before creating a pending attempt or state cookie.
  const url = providerAuthorizationUrl(provider, state, nonce);
  await OAuthAttempt.create({ stateHash: hash(state), provider, nonce, linkUser, expiresAt: new Date(Date.now() + 600_000) });
  setOAuthStateCookie(response, provider, state);
  response.json({ data: { url } });
}

export const startOAuth = asyncRoute((request, response) => begin(request, response));
export const linkOAuth = asyncRoute((request, response) => begin(request, response, request.auth!.userId));

async function handleOAuthCallback(request: Request, response: Response) {
  const provider = providerSchema.parse(request.params.provider);
  const data = request.method === "POST" ? request.body ?? {} : request.query;
  const state = typeof data.state === "string" ? data.state : "";
  const code = typeof data.code === "string" ? data.code : "";
  const browserState = getCookie(request, `campusfind_oauth_${provider}`);
  clearOAuthStateCookie(response, provider);
  if (!state || !code || !browserState || state !== browserState) {
    throw new AppError(400, "The sign-in request could not be verified. Please try again.", "OAUTH_STATE_INVALID");
  }
  const attempt = await OAuthAttempt.findOneAndUpdate(
    { stateHash: hash(state), provider, usedAt: null, expiresAt: { $gt: new Date() } },
    { usedAt: new Date() },
    { returnDocument: "after" },
  );
  if (!attempt) throw new AppError(400, "The sign-in request expired. Please try again.", "OAUTH_STATE_EXPIRED");
  const idToken = await exchangeOAuthCode(provider, code);
  const identity = await verifyProviderIdToken(provider, idToken, attempt.nonce);
  const campus = await activeCampusUniversity();
  let user = await User.findOne({ university: campus._id, identities: { $elemMatch: { provider, subject: identity.subject } } }).select("+restriction");

  if (attempt.linkUser) {
    const target = await User.findOne({ _id: attempt.linkUser, university: campus._id }).select("+restriction");
    if (!target || target.suspendedAt) throw new AppError(404, "The CampusFind account could not be found.", "USER_NOT_FOUND");
    if (user && user.id !== target.id) throw new AppError(409, "This provider account is linked to a different CampusFind account.", "OAUTH_IDENTITY_IN_USE");
    user = target;
  } else if (!user) {
    if (!identity.email || !identity.emailVerified) {
      response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauthError=account_not_found`);
      return;
    }
    const emailUser = await User.findOne({ email: identity.email, university: campus._id, verified: true }).select("+restriction");
    if (!emailUser) {
      response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauthError=account_not_found`);
      return;
    }
    user = emailUser;
  }

  if (!user || user.suspendedAt) throw new AppError(403, "This CampusFind account is unavailable.", "ACCOUNT_SUSPENDED");
  if (!user.verified) throw new AppError(403, "Verify your school email before signing in.", "EMAIL_NOT_VERIFIED");
  if (studentAccessPaused(user.restriction?.until)) {
    response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauthError=account_restricted`);
    return;
  }
  if (!user.identities.some(item => item.provider === provider && item.subject === identity.subject)) {
    user.identities.push({ provider, subject: identity.subject, email: identity.email });
    await user.save();
  }
  await createLoginSession({ id: user.id, universityId: campus._id.toString() }, response);
  response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauth=success`);
}

export const oauthCallback = asyncRoute(handleOAuthCallback);
