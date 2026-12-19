import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import type { Response } from "express";
import { AppError } from "../lib/errors.js";
import { StaffGrant, type Grant } from "../models/staff-grant.js";
import { User } from "../models/user.js";
import { UserSession } from "../models/user-session.js";
import { PushDevice } from "../models/push-device.js";
import { createLoginSession } from "./auth-session.js";
import { accessDenied, changed, eligibleForWorkspace, ownerId, recordAccess, type Actor } from "./staff-access.js";
import { digest, invalidFactor, matchingStep, openFactor, randomCode, sealFactor, setupKey } from "./staff-factor.js";

export async function staffAccount(actor: Actor, password?: string) {
  const account = await User.findOne({
    _id: actor.userId, university: actor.universityId, verified: true, suspendedAt: null,
    "deletionRequest.status": { $ne: "pending" },
  }).select(password === undefined ? "email" : "email +passwordHash");
  if (!account || !eligibleForWorkspace(account.id, account.email)) throw accessDenied();
  if (password !== undefined && (!account.passwordHash || !await bcrypt.compare(password, account.passwordHash))) throw invalidFactor();
  return account.email;
}

export function ownGrant(actor: Actor, email: string) {
  const owner = actor.userId === ownerId();
  return {
    university: actor.universityId, issuer: ownerId(), email,
    $or: [{ account: actor.userId }, { account: { $exists: false } }],
    role: owner ? "owner" as const : { $in: ["admin", "security"] as const },
  };
}

function validGrant(actor: Actor, email: string, recovery: boolean) {
  return {
    ...ownGrant(actor, email),
    ...(actor.userId !== ownerId() && { accessUntil: { $gt: new Date() } }),
    ...(recovery ? { state: "active" as const, account: actor.userId } : { state: "pending" as const, inviteExpiresAt: { $gt: new Date() } }),
  };
}

function challenge(actor: Actor, grant: Grant, expires: number) {
  return ["setup", actor.userId, actor.sessionId, grant.id, grant.version, grant.state, expires].join("/");
}

export async function startSetup(actor: Actor, input: { password: string; code: string; recovery: boolean }) {
  const email = await staffAccount(actor, input.password);
  const hashed = digest(input.code);
  const grant = await StaffGrant.findOne({
    ...validGrant(actor, email, input.recovery),
    ...(input.recovery ? { recoveryHashes: hashed } : { inviteHash: hashed }),
  });
  if (!grant) throw invalidFactor();
  const expires = Date.now() + 10 * 60_000;
  const secret = randomBytes(20);
  const token = await sealFactor(secret, challenge(actor, grant, expires));
  return { key: setupKey(secret), expires, token };
}

async function elevatedSession(actor: Actor, grant: Grant, response: Response, reset: boolean) {
  const now = new Date();
  const until = new Date(Math.min(now.getTime() + 15 * 60_000, grant.accessUntil?.getTime() ?? Infinity));
  // Rotate the session ID on elevation. A pre-existing access cookie cannot inherit staff access.
  const retired = await UserSession.updateOne({
    _id: actor.sessionId, user: actor.userId, revokedAt: null, expiresAt: { $gt: now },
  }, { revokedAt: now, expiresAt: now });
  if (!retired.matchedCount) throw new AppError(401, "Sign in again to verify your account.", "SESSION_REVOKED");
  if (reset) {
    await UserSession.updateMany({ user: actor.userId, revokedAt: null }, { revokedAt: now, expiresAt: now });
    await PushDevice.deleteMany({ user: actor.userId, session: { $ne: actor.sessionId } });
  }
  await createLoginSession({ id: actor.userId, universityId: actor.universityId }, response,
    { previous: actor.sessionId, proof: { staffGrant: grant.id, staffVersion: grant.version, staffUntil: until } });
  return until;
}

export async function finishSetup(actor: Actor, input: { token: string; expires: number; code: string; recovery: boolean }, response: Response) {
  const email = await staffAccount(actor);
  if (input.expires <= Date.now()) throw invalidFactor();
  const filter = validGrant(actor, email, input.recovery);
  const grant = await StaffGrant.findOne(filter);
  if (!grant || !await User.exists({ _id: ownerId(), university: actor.universityId, verified: true, suspendedAt: null })) throw invalidFactor();
  const secret = await openFactor(input.token, challenge(actor, grant, input.expires));
  const lastStep = matchingStep(secret, input.code);
  const factor = await sealFactor(secret, "factor/" + grant.id);
  const recoveryCodes = Array.from({ length: 6 }, randomCode);
  const active = await StaffGrant.findOneAndUpdate({ ...filter, _id: grant._id, version: grant.version }, {
    $set: { state: "active", factor, account: actor.userId, lastStep, recoveryHashes: recoveryCodes.map(digest) },
    $unset: { inviteHash: 1, inviteExpiresAt: 1 }, $inc: { version: 1 },
  }, { returnDocument: "after" });
  if (!active) throw changed();
  await recordAccess(actor, active, input.recovery ? "factor_replaced" : "activated");
  const until = await elevatedSession(actor, active, response, true);
  return { recoveryCodes, until };
}

export async function unlock(actor: Actor, input: { password: string; code: string }, response: Response) {
  const email = await staffAccount(actor, input.password);
  const filter = validGrant(actor, email, true);
  const grant = await StaffGrant.findOne(filter).select("+factor");
  if (!grant?.factor) throw invalidFactor();
  const secret = await openFactor(grant.factor, "factor/" + grant.id);
  const step = matchingStep(secret, input.code);
  const used = await StaffGrant.updateOne({ ...filter, _id: grant._id, version: grant.version, lastStep: { $lt: step } }, { lastStep: step });
  if (!used.modifiedCount) throw new AppError(409, "Wait for the next authenticator code and try again.", "STAFF_CODE_USED");
  await recordAccess(actor, grant, "unlocked");
  return { until: await elevatedSession(actor, grant, response, false) };
}
