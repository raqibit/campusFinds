import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { hasBelongingsAccess } from "../services/belongings-access.js";
import { eligibleForWorkspace } from "../services/staff-access.js";
import { appeal, checkStudentAccess, reviewEnabled } from "../services/student-review.js";
import { appealReasons } from "../config/student-review.js";
import type { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { Types } from "mongoose";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Claim } from "../models/claim.js";
import { EmailVerification } from "../models/email-verification.js";
import { OAuthAttempt } from "../models/oauth-attempt.js";
import { Report } from "../models/report.js";
import { University } from "../models/university.js";
import { User } from "../models/user.js";
import { env } from "../config/env.js";
import { assertClientOrigin, assertCookieMutationIsSameSite, clearLoginCookies, clearOAuthStateCookie, createLoginSession, getCookie, isCookieAuthenticated, revokeAccountSessions, revokeLoginSession, rotateLoginSession, setOAuthStateCookie, studentAccessPaused } from "../services/auth-session.js";
import { sendVerificationCode, usesLocalMailInbox, type VerificationDelivery } from "../services/email.js";
import { verifyProviderIdToken, exchangeOAuthCode, providerAuthorizationUrl, type OAuthProvider } from "../services/oauth.js";
import { memberIdentity } from "../config/campus.js";
import { validateRegularMatricNumber } from "../config/identity.js";

const router = Router();
const providerSchema = z.enum(["apple"]);
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "LOGIN_RATE_LIMITED", message: "Too many sign-in attempts. Please try again later." } },
});
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "RESET_RATE_LIMITED", message: "Too many password reset attempts. Please try again later." } },
});
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (request) => request.auth!.userId,
  message: { error: { code: "PASSWORD_CHANGE_RATE_LIMITED", message: "Too many password change attempts. Please try again later." } },
});
const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "REGISTRATION_RATE_LIMITED", message: "Too many registration attempts. Please try again later." } },
});
const resendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "VERIFICATION_RATE_LIMITED", message: "Too many code requests. Please try again later." } },
});
const codeAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "CODE_ATTEMPT_RATE_LIMITED", message: "Too many code attempts. Please try again later." } },
});
const oauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "OAUTH_RATE_LIMITED", message: "Too many sign-in requests. Please try again later." } },
});
const fullNameSchema = z.string().trim().min(3).max(80);
const registerSchema = z.object({
  fullName: fullNameSchema,
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  matricNumber: z.string().trim().min(4).max(30).transform((value) => value.toUpperCase()).optional(),
  password: z.string().min(8).max(128).refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password must be 72 bytes or fewer."),
});
const emailVerificationRegistrationSchema = registerSchema.omit({ email: true });
const loginSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128).refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password must be 72 bytes or fewer."),
});
const emailSchema = registerSchema.pick({ email: true });
type PendingRegistration = {
  fullName: string;
  matricNumber: string;
  passwordHash: string;
  university: Types.ObjectId;
};
type VerificationDispatch = VerificationDelivery | "cooldown";

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function verificationCampus() {
  return env.CAMPUS_SHORT_NAME === "UI" ? { $in: ["UI", null] } : env.CAMPUS_SHORT_NAME;
}

function hashVerificationCode(code: string) {
  return createHmac("sha256", env.JWT_SECRET).update(code).digest("hex");
}

function makeCode() {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

async function issueEmailCode(email: string, purpose: "email_verification" | "password_reset", options: {
  userId?: string;
  registration?: PendingRegistration;
} = {}): Promise<VerificationDispatch> {
  const existing = await EmailVerification.findOne({ campus: verificationCampus(), email, purpose })
    .select("updatedAt consumedAt expiresAt").lean();
  const now = Date.now();
  if (existing && !existing.consumedAt && existing.expiresAt.getTime() > now && now - existing.updatedAt.getTime() < 60_000) return "cooldown";
  const code = makeCode();
  const nextCode = {
      campus: env.CAMPUS_SHORT_NAME,
      email,
      purpose,
      user: options.userId || null,
      registration: options.registration,
      codeHash: hashVerificationCode(code),
      expiresAt: new Date(now + 15 * 60_000),
      attempts: 0,
      consumedAt: null,
  };
  if (existing) {
    const changed = await EmailVerification.updateOne(
      { _id: existing._id, updatedAt: existing.updatedAt },
      { $set: nextCode, ...(options.registration ? {} : { $unset: { registration: 1 } }) },
    );
    if (!changed.matchedCount) return "cooldown";
  } else {
    try { await EmailVerification.create(nextCode); }
    catch (issue) {
      if (issue && typeof issue === "object" && "code" in issue && issue.code === 11000) return "cooldown";
      throw issue;
    }
  }
  try {
    return await sendVerificationCode(email, code, purpose);
  } catch (issue) {
    // A failed delivery must not block a retry or invalidate a newer successful dispatch.
    await EmailVerification.updateOne(
      { campus: verificationCampus(), email, purpose, codeHash: nextCode.codeHash, consumedAt: null },
      { $set: { consumedAt: new Date() } },
    );
    throw issue;
  }
}

async function consumeEmailCode(verification: InstanceType<typeof EmailVerification>, code: string) {
  const supplied = Buffer.from(hashVerificationCode(code), "hex");
  const expected = Buffer.from(verification.codeHash, "hex");
  const matches = supplied.length === expected.length && timingSafeEqual(supplied, expected);
  if (!matches) {
    await EmailVerification.updateOne(
      { _id: verification._id, codeHash: verification.codeHash, consumedAt: null, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } },
      { $inc: { attempts: 1 } },
    );
    return false;
  }
  const consumed = await EmailVerification.findOneAndUpdate(
    { _id: verification._id, codeHash: verification.codeHash, consumedAt: null, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } },
    { $set: { consumedAt: new Date() } },
    { returnDocument: "after" },
  );
  return Boolean(consumed);
}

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

async function respondWithSession(user: InstanceType<typeof User>, university: { _id: Types.ObjectId; name: string; shortName: string; active?: boolean }, response: Response) {
  if (university.shortName !== env.CAMPUS_SHORT_NAME) throw new AppError(403, "Use your institution’s workspace.", "UNIVERSITY_OUT_OF_SCOPE");
  await createLoginSession({ id: user.id, universityId: university._id.toString() }, response);
  const account = safeUser(user, university);
  if (env.FEATURE_STAFF_ACCESS && env.STAFF_OWNER_ID === user.id) account.role = "student";
  response.json({ data: { user: account } });
}

async function activeCampusUniversity() {
  const university = await University.findOne({ shortName: env.CAMPUS_SHORT_NAME, active: true });
  if (!university) throw new AppError(503, "This campus workspace is unavailable.", "CAMPUS_UNAVAILABLE");
  return university;
}



router.use(["/register", "/verify-email", "/resend-verification", "/login", "/password-reset"], (request, _response, next) => {
  assertClientOrigin(request);
  next();
});

router.post(
  "/register",
  registrationLimiter,
  asyncRoute(async (request, response) => {
    const input = registerSchema.parse(request.body);
    const university = await activeCampusUniversity();
    const identity = memberIdentity(input.email);
    if (identity.studentType === "regular" && !input.matricNumber) {
      throw new AppError(422, "Enter your student or staff number.", "MATRIC_NUMBER_REQUIRED");
    }
    if (identity.studentType === "regular" && input.matricNumber) validateRegularMatricNumber(input.matricNumber);
    const existing = await User.findOne({ email: input.email, university: university._id });
    if (existing?.verified) throw new AppError(409, "An account with this email already exists.", "EMAIL_ALREADY_REGISTERED");
    const delivery = await issueEmailCode(identity.email, "email_verification", { userId: existing?.id });
    response.status(201).json({ data: { verificationRequired: true, email: input.email, delivery, localInbox: usesLocalMailInbox() || undefined } });
  }),
);

router.post(
  "/verify-email",
  codeAttemptLimiter,
  asyncRoute(async (request, response) => {
    const input = z.object({
      email: registerSchema.shape.email,
      code: z.string().regex(/^\d{6}$/),
      registration: emailVerificationRegistrationSchema.optional(),
    }).parse(request.body);
    const workspace = await activeCampusUniversity();
    let user = await User.findOne({ email: input.email, university: workspace._id }).select("+passwordHash");
    if (user?.verified) throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
    const verification = await EmailVerification.findOne({ campus: verificationCampus(), email: input.email, purpose: "email_verification", consumedAt: null, expiresAt: { $gt: new Date() } })
      .select("+codeHash +registration");
    if (!verification || verification.attempts >= 5) throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
    const registration = input.registration || verification.registration;
    let registrationUniversity: InstanceType<typeof University> | null = null;
    let studentIdentity: ReturnType<typeof memberIdentity> | null = null;
    if (registration) {
      registrationUniversity = workspace;
      if ("university" in registration && String(registration.university) !== workspace.id) throw new AppError(400, "Request a verification code from your campus.", "INVALID_VERIFICATION_CODE");
      studentIdentity = memberIdentity(input.email);
      const matricNumber = studentIdentity.studentType === "dlc"
        ? studentIdentity.matricNumber!
        : registration.matricNumber
          ? validateRegularMatricNumber(registration.matricNumber)
          : (() => { throw new AppError(422, "Enter your student or staff number.", "MATRIC_NUMBER_REQUIRED"); })();
      registration.matricNumber = matricNumber;
      const matricOwner = await User.findOne({
        university: registrationUniversity._id,
        matricNumber: registration.matricNumber,
        email: { $ne: input.email },
      }).select("_id");
      if (matricOwner) throw new AppError(409, "This matric number is already linked to another CampusFind account.", "MATRIC_NUMBER_ALREADY_REGISTERED");
    }
    if (!await consumeEmailCode(verification, input.code)) {
      throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
    }
    if (registration) {
      const verifiedMatricNumber = registration.matricNumber;
      if (!verifiedMatricNumber) throw new AppError(422, "Enter your student or staff number.", "MATRIC_NUMBER_REQUIRED");
      const passwordHash = "password" in registration
        ? await bcrypt.hash(registration.password, 12)
        : registration.passwordHash;
      const universityId = "university" in registration ? registration.university : registrationUniversity!._id;
      if (!user) {
        user = await User.create({
          fullName: registration.fullName,
          email: input.email,
          matricNumber: verifiedMatricNumber,
          passwordHash,
          university: universityId,
          membership: studentIdentity!.membership,
          studentType: studentIdentity!.studentType,
          matricVerified: studentIdentity!.studentType === "dlc",
          role: "student",
          verified: true,
        });
      } else {
        user.fullName = registration.fullName;
        user.matricNumber = verifiedMatricNumber;
        user.membership = studentIdentity!.membership;
        user.studentType = studentIdentity!.studentType;
        user.matricVerified = studentIdentity!.studentType === "dlc";
        user.passwordHash = passwordHash;
        user.university = universityId;
        user.verified = true;
      }
    } else if (!user) {
      throw new AppError(400, "This verification code is invalid or expired.", "INVALID_VERIFICATION_CODE");
    } else {
      user.verified = true;
    }
    await user.save();
    await EmailVerification.deleteOne({ _id: verification._id });
    await user.populate("university", "name shortName active");
    const university = user.university as unknown as { _id: Types.ObjectId; name: string; shortName: string; active: boolean };
    if (!university.active) throw new AppError(403, "This university workspace is inactive.", "UNIVERSITY_INACTIVE");
    await respondWithSession(user, university, response);
  }),
);

router.post(
  "/resend-verification",
  resendLimiter,
  asyncRoute(async (request, response) => {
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
  }),
);

router.post(
  "/login",
  loginLimiter,
  asyncRoute(async (request, response) => {
    const input = loginSchema.parse(request.body);
    const user = await User.findOne({ email: input.email }).select("+passwordHash +restriction").populate("university", "name shortName active");
    const passwordMatches = user?.passwordHash ? await bcrypt.compare(input.password, user.passwordHash) : false;
    if (!user || !passwordMatches) throw new AppError(401, "Email or password is incorrect.", "INVALID_CREDENTIALS");
    if (user.suspendedAt) throw new AppError(403, "This account is suspended.", "ACCOUNT_SUSPENDED");
    if (!user.verified) throw new AppError(403, "Verify your school email before signing in.", "EMAIL_NOT_VERIFIED");
    const university = user.university as unknown as { _id: Types.ObjectId; name: string; shortName: string; active: boolean };
    if (!university?.active) throw new AppError(403, "This university workspace is inactive.", "UNIVERSITY_INACTIVE");
    if (university.shortName !== env.CAMPUS_SHORT_NAME) throw new AppError(403, "Use the CampusFind workspace for your institution.", "UNIVERSITY_OUT_OF_SCOPE");
    checkStudentAccess(user.restriction);
    await respondWithSession(user, university, response);
  }),
);

router.post("/appeal", loginLimiter, asyncRoute(async (request, response) => {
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
}));

router.post(
  "/password-reset/request",
  resetLimiter,
  asyncRoute(async (request, response) => {
    const input = emailSchema.parse(request.body);
    const user = await User.findOne({ email: input.email, university: (await activeCampusUniversity())._id, verified: true, suspendedAt: null }).select("email");
    if (user) {
      try { await issueEmailCode(user.email, "password_reset", { userId: user.id }); }
      catch (issue) {
        if (!(issue instanceof AppError) || issue.code !== "EMAIL_DELIVERY_UNAVAILABLE") throw issue;
      }
    }
    response.json({ data: { accepted: true, localInbox: usesLocalMailInbox() || undefined } });
  }),
);

router.post(
  "/password-reset/confirm",
  resetLimiter,
  codeAttemptLimiter,
  asyncRoute(async (request, response) => {
    const input = emailSchema.extend({ code: z.string().regex(/^\d{6}$/), password: registerSchema.shape.password }).parse(request.body);
    const user = await User.findOne({ email: input.email, university: (await activeCampusUniversity())._id, verified: true, suspendedAt: null }).select("+passwordHash");
    const verification = user && await EmailVerification.findOne({ campus: verificationCampus(), email: input.email, user: user._id, purpose: "password_reset", consumedAt: null, expiresAt: { $gt: new Date() } }).select("+codeHash");
    if (!user || !verification || verification.attempts >= 5) throw new AppError(400, "This reset code is invalid or expired.", "INVALID_RESET_CODE");
    if (!await consumeEmailCode(verification, input.code)) {
      throw new AppError(400, "This reset code is invalid or expired.", "INVALID_RESET_CODE");
    }
    await replacePassword(user, input.password);
    response.json({ data: { updated: true } });
  }),
);

async function replacePassword(user: { _id: Types.ObjectId; email: string; passwordHash?: string | null }, password: string) {
  const updated = await User.updateOne(
    { _id: user._id, email: user.email, verified: true, suspendedAt: null, passwordHash: user.passwordHash ?? null },
    { $set: { passwordHash: await bcrypt.hash(password, 12) } },
  );
  if (!updated.matchedCount) {
    throw new AppError(409, "Your password changed during this request. Sign in again or request a new reset code.", "PASSWORD_CHANGED");
  }
  await Promise.all([
    EmailVerification.deleteMany({ email: user.email, purpose: "password_reset" }),
    revokeAccountSessions(user._id),
  ]);
}

router.post(
  "/password/change",
  requireAuth,
  passwordChangeLimiter,
  asyncRoute(async (request, response) => {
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
  }),
);

router.post(
  "/refresh",
  asyncRoute(async (request, response) => {
    assertCookieMutationIsSameSite(request);
    await rotateLoginSession(request, response);
    response.status(204).end();
  }),
);

router.post(
  "/logout",
  asyncRoute(async (request, response) => {
    assertCookieMutationIsSameSite(request);
    await revokeLoginSession(request, response);
    response.status(204).end();
  }),
);

router.post(
  "/logout-all",
  requireAuth,
  asyncRoute(async (request, response) => {
    await revokeAccountSessions(request.auth!.userId);
    clearLoginCookies(response);
    response.status(204).end();
  }),
);

router.post(
  "/oauth/:provider/start",
  oauthLimiter,
  asyncRoute(async (request, response) => {
    const provider = providerSchema.parse(request.params.provider) as OAuthProvider;
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    await OAuthAttempt.create({ stateHash: hash(state), provider, nonce, expiresAt: new Date(Date.now() + 10 * 60_000) });
    setOAuthStateCookie(response, provider, state);
    response.json({ data: { url: providerAuthorizationUrl(provider, state, nonce) } });
  }),
);

router.post(
  "/oauth/:provider/link",
  requireAuth,
  oauthLimiter,
  asyncRoute(async (request, response) => {
    const provider = providerSchema.parse(request.params.provider) as OAuthProvider;
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    await OAuthAttempt.create({ stateHash: hash(state), provider, nonce, linkUser: request.auth!.userId, expiresAt: new Date(Date.now() + 10 * 60_000) });
    setOAuthStateCookie(response, provider, state);
    response.json({ data: { url: providerAuthorizationUrl(provider, state, nonce) } });
  }),
);

async function handleOAuthCallback(request: Request, response: Response) {
  const provider = providerSchema.parse(request.params.provider) as OAuthProvider;
  const data = request.method === "POST" ? request.body : request.query;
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
  let user = await User.findOne({ university: campus._id, identities: { $elemMatch: { provider, subject: identity.subject } } }).select("+restriction").populate("university", "name shortName active");

  if (attempt.linkUser) {
    const target = await User.findOne({ _id: attempt.linkUser, university: campus._id }).select("+restriction").populate("university", "name shortName active");
    if (!target || target.suspendedAt) throw new AppError(404, "The CampusFind account could not be found.", "USER_NOT_FOUND");
    if (user && user.id !== target.id) throw new AppError(409, "This provider account is linked to a different CampusFind account.", "OAUTH_IDENTITY_IN_USE");
    user = target;
  } else if (!user) {
    if (!identity.email || !identity.emailVerified) {
      response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauthError=account_not_found`);
      return;
    }
    const emailUser = await User.findOne({ email: identity.email, university: campus._id, verified: true }).select("+restriction").populate("university", "name shortName active");
    if (!emailUser) {
      response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauthError=account_not_found`);
      return;
    }
    user = emailUser;
  }

  if (!user || user.suspendedAt) throw new AppError(403, "This CampusFind account is unavailable.", "ACCOUNT_SUSPENDED");
  if (!user.verified) throw new AppError(403, "Verify your school email before signing in.", "EMAIL_NOT_VERIFIED");
  const university = user.university as unknown as { _id: Types.ObjectId; name: string; shortName: string; active: boolean };
  if (!university.active || university.shortName !== env.CAMPUS_SHORT_NAME) throw new AppError(403, "Use the CampusFind workspace for your institution.", "UNIVERSITY_OUT_OF_SCOPE");
  if (studentAccessPaused(user.restriction?.until)) {
    response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauthError=account_restricted`);
    return;
  }
  if (!user.identities.some(item => item.provider === provider && item.subject === identity.subject)) {
    user.identities.push({ provider, subject: identity.subject, email: identity.email });
    await user.save();
  }
  await createLoginSession({ id: user.id, universityId: university._id.toString() }, response);
  response.redirect(`${env.CLIENT_ORIGIN.split(",")[0]}?oauth=success`);
}

router.get("/oauth/:provider/callback", asyncRoute(handleOAuthCallback));
router.post("/oauth/:provider/callback", asyncRoute(handleOAuthCallback));

router.get(
  "/me",
  (request, response, next) => {
    if (request.query.optional === "true" && !request.header("authorization") && !isCookieAuthenticated(request)) {
      response.status(204).end();
      return;
    }
    next();
  },
  requireAuth,
  asyncRoute(async (request, response) => {
    const user = await User.findById(request.auth!.userId).populate("university", "name shortName").lean();
    if (!user) throw new AppError(404, "User not found.", "USER_NOT_FOUND");
    const university = user.university as unknown as { _id: Types.ObjectId; name: string; shortName: string };
    const staff = request.auth!.staff;
    response.json({ data: { user: {
      ...safeUser(user, university), role: request.auth!.role,
      ...(staff && { staffRemainingMs: Math.max(0, staff.until.getTime() - Date.now()) }),
    } } });
  }),
);

router.get(
  "/me/activity",
  requireAuth,
  asyncRoute(async (request, response) => {
    const { userId, universityId } = request.auth!;
    const ownedReports = { reporter: userId, university: universityId };
    const [reports, claims, returns] = await Promise.all([
      Report.countDocuments(ownedReports),
      Claim.countDocuments({ claimant: userId }),
      Report.countDocuments({ ...ownedReports, status: "returned" }),
    ]);
    response.json({ data: { reports, claims, returns } });
  }),
);

router.patch(
  "/me",
  requireAuth,
  asyncRoute(async (request, response) => {
    const { fullName } = z.object({ fullName: fullNameSchema }).strict().parse(request.body);
    const updated = await User.findOneAndUpdate(
      { _id: request.auth!.userId, university: request.auth!.universityId },
      { $set: { fullName } },
      { returnDocument: "after", runValidators: true },
    ).select("fullName").lean();
    if (!updated) throw new AppError(404, "User not found.", "USER_NOT_FOUND");
    response.json({ data: { fullName: updated.fullName } });
  }),
);

export default router;
