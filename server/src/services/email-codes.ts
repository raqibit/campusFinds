import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Types } from "mongoose";
import { env } from "../config/env.js";
import { EmailVerification } from "../models/email-verification.js";
import { sendVerificationCode, type VerificationDelivery } from "./email.js";

type PendingRegistration = {
  fullName: string;
  matricNumber: string;
  passwordHash: string;
  university: Types.ObjectId;
};

type VerificationDispatch = VerificationDelivery | "cooldown";

export function verificationCampus() {
  return env.CAMPUS_SHORT_NAME === "UI" ? { $in: ["UI", null] } : env.CAMPUS_SHORT_NAME;
}

function hashVerificationCode(code: string) {
  return createHmac("sha256", env.JWT_SECRET).update(code).digest("hex");
}

function makeCode() {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export async function issueEmailCode(email: string, purpose: "email_verification" | "password_reset", options: {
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

export async function consumeEmailCode(verification: InstanceType<typeof EmailVerification>, code: string) {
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
