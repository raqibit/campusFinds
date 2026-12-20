import { rateLimit } from "express-rate-limit";

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "LOGIN_RATE_LIMITED", message: "Too many sign-in attempts. Please try again later." } },
});

export const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "RESET_RATE_LIMITED", message: "Too many password reset attempts. Please try again later." } },
});

export const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (request) => request.auth!.userId,
  message: { error: { code: "PASSWORD_CHANGE_RATE_LIMITED", message: "Too many password change attempts. Please try again later." } },
});

export const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "REGISTRATION_RATE_LIMITED", message: "Too many registration attempts. Please try again later." } },
});

export const resendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "VERIFICATION_RATE_LIMITED", message: "Too many code requests. Please try again later." } },
});

export const codeAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "CODE_ATTEMPT_RATE_LIMITED", message: "Too many code attempts. Please try again later." } },
});

export const oauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "OAUTH_RATE_LIMITED", message: "Too many sign-in requests. Please try again later." } },
});
