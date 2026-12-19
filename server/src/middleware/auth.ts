import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { accessTokenFromRequest, assertCookieMutationIsSameSite, studentAccessPaused } from "../services/auth-session.js";
import { UserSession } from "../models/user-session.js";
import { University } from "../models/university.js";
import { User } from "../models/user.js";
import type { UserRole } from "../services/jwt.js";
import { memberIdentity } from "../config/campus.js";
import { sessionGrant } from "../services/staff-access.js";

const tokenPayloadSchema = z.object({
  sub: z.string().regex(/^[a-f\d]{24}$/i),
  universityId: z.string().regex(/^[a-f\d]{24}$/i),
  sid: z.string().regex(/^[a-f\d]{24}$/i),
  iat: z.number().int().positive(),
  exp: z.number().int().positive(),
});

type AuthContext = {
  userId: Types.ObjectId;
  role: UserRole;
  email: string;
  verified: boolean;
  suspendedAt: Date | null;
  restrictedUntil?: Date;
  universityId: Types.ObjectId;
  universityActive: boolean;
  universityShortName: string;
  staffGrant?: Types.ObjectId;
  staffVersion?: number;
  staffUntil?: Date;
};

export async function requireAuth(request: Request, _response: Response, next: NextFunction) {
  const token = accessTokenFromRequest(request);

  if (!token) {
    next(new AppError(401, "Sign in to continue.", "AUTH_REQUIRED"));
    return;
  }

  try {
    assertCookieMutationIsSameSite(request);
  } catch (error) {
    next(error);
    return;
  }

  let payload: z.infer<typeof tokenPayloadSchema>;
  try {
    const verified = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "campusfind-api",
      audience: "campusfind-app",
    });
    const parsed = tokenPayloadSchema.safeParse(verified);
    if (!parsed.success) throw new Error("Invalid access token claims.");
    payload = parsed.data;
  } catch {
    next(new AppError(401, "Your session has expired. Please sign in again.", "INVALID_TOKEN"));
    return;
  }

  try {
    const [context] = await UserSession.aggregate<AuthContext>([
      { $match: { _id: new Types.ObjectId(payload.sid), user: new Types.ObjectId(payload.sub), revokedAt: null, expiresAt: { $gt: new Date() } } },
      { $lookup: { from: User.collection.name, localField: "user", foreignField: "_id", as: "account" } },
      { $unwind: "$account" },
      { $lookup: { from: University.collection.name, localField: "account.university", foreignField: "_id", as: "campus" } },
      { $unwind: "$campus" },
      { $project: {
        userId: "$account._id",
        role: "$account.role",
        email: "$account.email",
        verified: "$account.verified",
        suspendedAt: "$account.suspendedAt",
        restrictedUntil: "$account.restriction.until",
        universityId: "$campus._id",
        universityActive: "$campus.active",
        universityShortName: "$campus.shortName",
        staffGrant: 1,
        staffVersion: 1,
        staffUntil: 1,
      } },
    ]);
    if (!context || context.userId.toString() !== payload.sub) {
      next(new AppError(401, "Your session has expired. Please sign in again.", "SESSION_REVOKED"));
      return;
    }
    if (context.suspendedAt || !context.verified || studentAccessPaused(context.restrictedUntil)) {
      next(new AppError(401, "This account cannot continue its session.", "ACCOUNT_UNAVAILABLE"));
      return;
    }
    const membership = context.role === "student" || context.role === "finder" ? memberIdentity(context.email).membership : undefined;
    if (context.universityId.toString() !== payload.universityId || context.universityShortName !== env.CAMPUS_SHORT_NAME) {
      next(new AppError(401, "This session is no longer valid for this campus.", "SESSION_SCOPE_INVALID"));
      return;
    }
    if (!context.universityActive) {
      next(new AppError(403, "This university workspace is inactive.", "UNIVERSITY_INACTIVE"));
      return;
    }
    const staff = await sessionGrant(context);
    // A managed role belongs only to a recently verified session.
    const owner = env.FEATURE_STAFF_ACCESS && env.STAFF_OWNER_ID === payload.sub;
    const role = staff ? (staff.role === "owner" ? "admin" : staff.role) : owner ? "student" : context.role;
    request.auth = {
      sessionId: payload.sid,
      userId: context.userId.toString(),
      universityId: context.universityId.toString(),
      role,
      staff,
      membership,
    };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAdmin(request: Request, _response: Response, next: NextFunction) {
  if (request.auth?.role !== "admin") {
    next(new AppError(403, "Administrator access is required.", "FORBIDDEN"));
    return;
  }
  next();
}

export function requireSecurityStaff(request: Request, _response: Response, next: NextFunction) {
  if (request.auth?.role !== "security" && request.auth?.role !== "admin") {
    next(new AppError(403, "Security staff access is required.", "FORBIDDEN"));
    return;
  }
  next();
}
