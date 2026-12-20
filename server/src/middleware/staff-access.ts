import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { accessDenied, ownerId } from "../services/staff-access.js";

const limited = (limit: number) => rateLimit({
  windowMs: 15 * 60_000, limit, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, skipSuccessfulRequests: true,
  message: { error: { code: "STAFF_RATE_LIMITED", message: "Too many attempts. Wait 15 minutes and try again." } },
});

export const attempts = limited(6);

export const deliveries = rateLimit({
  windowMs: 60 * 60_000, limit: 12, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "STAFF_INVITE_LIMIT", message: "Invitation limit reached. Try again in an hour." } },
});

export const ownerOnly: RequestHandler = (request, _response, next) => {
  if (request.auth!.userId !== ownerId() || request.auth!.staff?.role !== "owner") return next(accessDenied());
  next();
};

export const limitReportScan = rateLimit({
  windowMs: 60_000, limit: 2, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "REPORT_SCAN_LIMIT", message: "Wait a minute before checking reports again." } },
});
