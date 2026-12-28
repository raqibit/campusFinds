import { hasBelongingsAccess } from "../services/belongings-access.js";
import { eligibleForWorkspace } from "../services/staff-access.js";
import { appeal, checkStudentAccess, reviewEnabled } from "../services/student-review.js";
import { appealReasons } from "../config/student-review.js";
import type { Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Types } from "mongoose";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Claim } from "../models/claim.js";
import { EmailVerification } from "../models/email-verification.js";
import { Report } from "../models/report.js";
import { activeCampusUniversity } from "../services/campus-workspace.js";
import { User } from "../models/user.js";
import { env } from "../config/env.js";
import {
  assertClientOrigin, assertCookieMutationIsSameSite, clearLoginCookies, createLoginSession,
  revokeAccountSessions, revokeLoginSession, rotateLoginSession,
} from "../services/auth-session.js";
import { usesLocalMailInbox } from "../services/email.js";
import { consumeEmailCode, issueEmailCode, verificationCampus } from "../services/email-codes.js";
import { memberIdentity } from "../config/campus.js";
import { validateRegularMatricNumber } from "../config/identity.js";

import { emailSchema, loginSchema, registerSchema, verifySchema, resetPasswordSchema } from "../validation/account.js";

type AccountCampus = { _id: Types.ObjectId; name: string; shortName: string; active: boolean };

function safeUser(user: {
  id?: string;
  _id?: Types.ObjectId | string;
  fullName: string;
  email: string;
  matricNumber: string;
  studentType?: "regular" | "dlc";
  matricVerified?: boolean;
  membership?: string;
  role: "student" | "finder" | "security" | "admin";
  verified: boolean;
  identities?: { provider: string }[];
}, university: { _id: Types.ObjectId; name: string; shortName: string }) {
  return {
    id: user.id || user._id?.toString() || "",
    fullName: user.fullName,
    email: user.email,
    matricNumber: user.matricNumber,
    studentType: user.studentType || "regular",
    membership: user.membership || "student",
    matricVerified: Boolean(user.matricVerified),
    role: user.role,
    verified: user.verified,
    ...(eligibleForWorkspace(user.id || user._id?.toString() || "", user.email) && { staffWorkspace: true }),
    ...(hasBelongingsAccess(user.email, user.role) && { features: { belongings: true, recoveryTags: env.FEATURE_RECOVERY_TAGS } }),
    linkedProviders: user.identities?.some((identity) => identity.provider === "apple") ? ["apple"] : [],
    university: { id: university._id.toString(), name: university.name, shortName: university.shortName },
  };
}

async function respondWithSession(user: Parameters<typeof safeUser>[0] & { id: string }, university: AccountCampus, response: Response) {
  if (university.shortName !== env.CAMPUS_SHORT_NAME) throw new AppError(403, "Use your institution’s workspace.", "UNIVERSITY_OUT_OF_SCOPE");
  await createLoginSession({ id: user.id, universityId: university._id.toString() }, response);
  const account = safeUser(user, university);
  if (env.FEATURE_STAFF_ACCESS && env.STAFF_OWNER_ID === user.id) account.role = "student";
  response.json({ data: { user: account } });
}

export const register = asyncRoute(async (request, response) => {
  const input = registerSchema.parse(request.body);
  const university = await activeCampusUniversity();
  const identity = memberIdentity(input.email);
  if (identity.studentType === "regular" && !input.matricNumber) {
    throw new AppError(422, "Enter your student or staff number.", "MATRIC_NUMBER_REQUIRED");
  }
  if (identity.studentType === "regular" && input.matricNumber) validateRegularMatricNumber(input.matricNumber);
  const existing = await User.findOne({ email: input.email, university: university._id }).select("verified");
  if (existing?.verified) throw new AppError(409, "An account with this email already exists.", "EMAIL_ALREADY_REGISTERED");
  const delivery = await issueEmailCode(identity.email, "email_verification", { userId: existing?.id });
  response.status(201).json({ data: { verificationRequired: true, email: input.email, delivery, localInbox: usesLocalMailInbox() || undefined } });
});

export const verifyEmail = asyncRoute(async (request, response) => {
  const input = verifySchema.parse(request.body);
  const workspace = await activeCampusUniversity();
  let user = await User.findOne({ email: input.email, university: workspace._id }).select("+passwordHash");
  if (user?.verified) throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
  const verification = await EmailVerification.findOne({ campus: verificationCampus(), email: input.email, purpose: "email_verification", consumedAt: null, expiresAt: { $gt: new Date() } })
    .select("+codeHash +registration");
  if (!verification || verification.attempts >= 5) throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
  const registration = input.registration || verification.registration;
  const identity = registration ? memberIdentity(input.email) : undefined;
  let verifiedMatric: string | undefined;
  if (user?.suspendedAt) throw new AppError(403, "This account is suspended.", "ACCOUNT_SUSPENDED");
  if (registration && identity) {
    if ("university" in registration && String(registration.university) !== workspace.id) {
      throw new AppError(400, "Request a verification code from your campus.", "INVALID_VERIFICATION_CODE");
    }
    const matric = identity.studentType === "dlc" ? identity.matricNumber : registration.matricNumber;
    if (!matric) throw new AppError(422, "Enter your student or staff number.", "MATRIC_NUMBER_REQUIRED");
    verifiedMatric = identity.studentType === "dlc" ? matric : validateRegularMatricNumber(matric);
    if (await User.exists({ university: workspace._id, matricNumber: verifiedMatric, email: { $ne: input.email } })) {
      throw new AppError(409, "This matric number is already linked to another CampusFind account.", "MATRIC_NUMBER_ALREADY_REGISTERED");
    }
  }

  if (!await consumeEmailCode(verification, input.code)) {
    throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
  }
  if (registration && identity && verifiedMatric) {
    user ??= new User({ email: input.email, university: workspace._id, role: "student" });
    user.fullName = registration.fullName;
    user.matricNumber = verifiedMatric;
    user.membership = identity.membership;
    user.studentType = identity.studentType;
    user.matricVerified = identity.studentType === "dlc";
    user.passwordHash = "password" in registration
      ? await bcrypt.hash(registration.password, 12)
      : registration.passwordHash;
  }
  if (!user) throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
  user.verified = true;
  await user.save();
  // Another request may already have issued a new code in this record.
  await EmailVerification.deleteOne({ _id: verification._id, codeHash: verification.codeHash, consumedAt: { $ne: null } });
  await respondWithSession(user, workspace, response);
});

export const resendVerification = asyncRoute(async (request, response) => {
  const input = emailSchema.parse(request.body);
  const user = await User.findOne({ email: input.email, university: (await activeCampusUniversity())._id });
  const pendingVerification = await EmailVerification.findOne({ campus: verificationCampus(), email: input.email, purpose: "email_verification" }).select("+registration user updatedAt");
  if (pendingVerification && !user?.verified) {
    await issueEmailCode(input.email, "email_verification", {
      userId: pendingVerification.user?.toString() || undefined,
      registration: pendingVerification.registration as { fullName: string; matricNumber: string; passwordHash: string; university: Types.ObjectId } | undefined,
    });
  } else if (user && !user.verified && !pendingVerification) {
    await issueEmailCode(user.email, "email_verification", { userId: user.id });
  }
  response.json({ data: { accepted: true, localInbox: usesLocalMailInbox() || undefined } });
});

export const login = asyncRoute(async (request, response) => {
  const input = loginSchema.parse(request.body);
  const user = await User.findOne({ email: input.email }).select("+passwordHash +restriction").populate<{ university: AccountCampus | null }>("university", "name shortName active");
  const passwordMatches = user?.passwordHash ? await bcrypt.compare(input.password, user.passwordHash) : false;
  if (!user || !passwordMatches) throw new AppError(401, "Email or password is incorrect.", "INVALID_CREDENTIALS");
  if (user.suspendedAt) throw new AppError(403, "This account is suspended.", "ACCOUNT_SUSPENDED");
  if (!user.verified) throw new AppError(403, "Verify your school email before signing in.", "EMAIL_NOT_VERIFIED");
  const university = user.university;
  if (!university?.active) throw new AppError(403, "This university workspace is inactive.", "UNIVERSITY_INACTIVE");
  if (university.shortName !== env.CAMPUS_SHORT_NAME) throw new AppError(403, "Use the CampusFind workspace for your institution.", "UNIVERSITY_OUT_OF_SCOPE");
  checkStudentAccess(user.restriction);
  await respondWithSession(user, university, response);
});

export const submitAppeal = asyncRoute(async (request, response) => {
  if (!reviewEnabled()) throw new AppError(404, "Account review unavailable.", "NOT_FOUND");
  assertClientOrigin(request);
  const input = loginSchema.extend({ basis: z.enum(Object.keys(appealReasons) as (keyof typeof appealReasons)[]) }).strict().parse(request.body);
  const campus = await activeCampusUniversity();
  const user = await User.findOne({ email: input.email, university: campus._id, verified: true, suspendedAt: null }).select("+passwordHash");
  if (!user?.passwordHash || !await bcrypt.compare(input.password, user.passwordHash)) {
    throw new AppError(401, "Email or password is incorrect.", "INVALID_CREDENTIALS");
  }
  await appeal(user.id, campus.id, input.basis);
  response.status(204).end();
});

export const requestPasswordReset = asyncRoute(async (request, response) => {
  const input = emailSchema.parse(request.body);
  const user = await User.findOne({ email: input.email, university: (await activeCampusUniversity())._id, verified: true, suspendedAt: null }).select("email");
  if (user) {
    try { await issueEmailCode(user.email, "password_reset", { userId: user.id }); }
    catch (issue) {
      if (!(issue instanceof AppError) || issue.code !== "EMAIL_DELIVERY_UNAVAILABLE") throw issue;
    }
  }
  response.json({ data: { accepted: true, localInbox: usesLocalMailInbox() || undefined } });
});

export const confirmPasswordReset = asyncRoute(async (request, response) => {
  const input = resetPasswordSchema.parse(request.body);
  const user = await User.findOne({ email: input.email, university: (await activeCampusUniversity())._id, verified: true, suspendedAt: null }).select("+passwordHash");
  const verification = user && await EmailVerification.findOne({ campus: verificationCampus(), email: input.email, user: user._id, purpose: "password_reset", consumedAt: null, expiresAt: { $gt: new Date() } }).select("+codeHash");
  if (!user || !verification || verification.attempts >= 5) throw new AppError(400, "This reset code is invalid or expired.", "INVALID_RESET_CODE");
  if (!await consumeEmailCode(verification, input.code)) {
    throw new AppError(400, "This reset code is invalid or expired.", "INVALID_RESET_CODE");
  }
  await replacePassword(user, input.password);
  response.json({ data: { updated: true } });
});

async function replacePassword(user: { _id: Types.ObjectId; email: string; passwordHash?: string | null }, password: string) {
  const updated = await User.updateOne(
    { _id: user._id, email: user.email, verified: true, suspendedAt: null, passwordHash: user.passwordHash ?? null },
    { $set: { passwordHash: await bcrypt.hash(password, 12) } },
  );
  if (!updated.matchedCount) {
    throw new AppError(409, "Your password changed during this request. Sign in again or request a new reset code.", "PASSWORD_CHANGED");
  }
  await Promise.all([
    EmailVerification.deleteMany({ campus: verificationCampus(), email: user.email, purpose: "password_reset" }),
    revokeAccountSessions(user._id),
  ]);
}

export const changePassword = asyncRoute(async (request, response) => {
  const input = z.object({
    currentPassword: loginSchema.shape.password,
    newPassword: registerSchema.shape.password,
  }).strict().parse(request.body);
  const user = await User.findById(request.auth!.userId).select("email +passwordHash");
  if (!user) throw new AppError(404, "User not found.", "USER_NOT_FOUND");
  if (!user.passwordHash) {
    throw new AppError(409, "This account uses a linked sign-in provider and has no CampusFind password.", "PASSWORD_NOT_SET");
  }
  if (!await bcrypt.compare(input.currentPassword, user.passwordHash)) {
    throw new AppError(400, "The current password is incorrect.", "CURRENT_PASSWORD_INVALID");
  }
  await replacePassword(user, input.newPassword);
  clearLoginCookies(response);
  response.status(204).end();
});

export const refreshSession = asyncRoute(async (request, response) => {
  assertCookieMutationIsSameSite(request);
  await rotateLoginSession(request, response);
  response.status(204).end();
});

export const logout = asyncRoute(async (request, response) => {
  assertCookieMutationIsSameSite(request);
  await revokeLoginSession(request, response);
  response.status(204).end();
});

export const logoutAll = asyncRoute(async (request, response) => {
  await revokeAccountSessions(request.auth!.userId);
  clearLoginCookies(response);
  response.status(204).end();
});

export const getCurrentAccount = asyncRoute(async (request, response) => {
  const user = await User.findOne({ _id: request.auth!.userId, university: request.auth!.universityId })
    .select("fullName email matricNumber studentType matricVerified membership role verified identities.provider university")
    .populate<{ university: AccountCampus | null }>("university", "name shortName active").lean();
  if (!user?.university?.active) throw new AppError(404, "User not found.", "USER_NOT_FOUND");
  const university = user.university;
  const staff = request.auth!.staff;
  response.json({ data: { user: {
    ...safeUser(user, university), role: request.auth!.role,
    ...(staff && { staffRemainingMs: Math.max(0, staff.until.getTime() - Date.now()) }),
  } } });
});

export const getAccountActivity = asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const ownedReports = { reporter: userId, university: universityId, privateClaimFor: null };
  const [reports, claims, returns] = await Promise.all([
    Report.countDocuments(ownedReports),
    Claim.countDocuments({ claimant: userId }),
    Report.countDocuments({ reporter: userId, university: universityId, status: "returned" }),
  ]);
  response.json({ data: { reports, claims, returns } });
});

export const updateAccount = asyncRoute(async (request, response) => {
  const { fullName } = z.object({ fullName: registerSchema.shape.fullName }).strict().parse(request.body);
  const updated = await User.findOneAndUpdate(
    { _id: request.auth!.userId, university: request.auth!.universityId },
    { $set: { fullName } },
    { returnDocument: "after", runValidators: true },
  ).select("fullName").lean();
  if (!updated) throw new AppError(404, "User not found.", "USER_NOT_FOUND");
  response.json({ data: { fullName: updated.fullName } });
});
