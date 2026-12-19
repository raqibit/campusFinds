import type { Types } from "mongoose";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { AuditEvent } from "../models/audit-event.js";
import { StaffGrant, type Grant } from "../models/staff-grant.js";
import { User } from "../models/user.js";
import { revokeAccountSessions } from "./auth-session.js";
import { sendStaffInvitation } from "./email.js";
import { digest, randomCode } from "./staff-factor.js";

export type Actor = NonNullable<Express.Request["auth"]>;
export const ownerId = () => env.STAFF_OWNER_ID;
export const accessDenied = () => new AppError(403, "This account does not have permission for that action.", "STAFF_FORBIDDEN");
export const changed = () => new AppError(409, "Access changed. Refresh the workspace and check the current assignment.", "STAFF_CHANGED");

function allowedAddress(email: string) {
  return email.endsWith("@" + env.CAMPUS_EMAIL_DOMAIN) &&
    env.CAMPUS_STAFF_EMAILS.toLowerCase().split(",").some(value => value.trim() === email);
}

export function eligibleForWorkspace(id: string, email: string) {
  return env.FEATURE_STAFF_ACCESS && (id === ownerId() || allowedAddress(email));
}

export async function sessionGrant(input: {
  staffGrant?: Types.ObjectId; staffUntil?: Date; staffVersion?: number;
  userId: Types.ObjectId; email: string; universityId: Types.ObjectId;
}): Promise<Actor["staff"]> {
  const { staffGrant, staffVersion, staffUntil, userId, email, universityId } = input;
  if (!staffGrant || !staffVersion || !staffUntil || staffUntil <= new Date() ||
      !eligibleForWorkspace(userId.toString(), email)) return;
  const grant = await StaffGrant.findOne({
    _id: staffGrant, account: userId, email, university: universityId,
    issuer: ownerId(), state: "active", version: staffVersion,
  }).select("role accessUntil").lean();
  if (!grant || (grant.role === "owner") !== (userId.toString() === ownerId())) return;
  if (grant.role !== "owner" && (!grant.accessUntil || grant.accessUntil <= new Date())) return;
  return { role: grant.role, until: staffUntil };
}

export async function recordAccess(actor: Actor, grant: Grant, action: string, reason?: string) {
  await AuditEvent.create({
    university: actor.universityId, actor: actor.userId, action: "staff." + action,
    targetType: "StaffGrant", targetId: grant.id,
    metadata: { role: grant.role, version: grant.version, reason },
  });
}

export function publicGrant(grant: Grant) {
  const now = new Date();
  const expired = grant.state !== "revoked" && (
    (grant.accessUntil && grant.accessUntil <= now) ||
    (grant.state === "pending" && grant.inviteExpiresAt && grant.inviteExpiresAt <= now)
  );
  return {
    id: grant.id, email: grant.email, role: grant.role, version: grant.version,
    state: expired ? "expired" : grant.state, inviteExpiresAt: grant.inviteExpiresAt,
    accessUntil: grant.accessUntil, sentAt: grant.sentAt,
  };
}

export async function invite(actor: Actor, email: string, role: Grant["role"], days: number) {
  const owner = role === "owner";
  if (actor.userId !== ownerId() || (!owner && (actor.staff?.role !== "owner" || !allowedAddress(email)))) throw accessDenied();
  const university = actor.universityId;
  const target = await User.findOne({ university, email }).select("role verified suspendedAt +deletionRequest");
  if (owner ? target?.id !== ownerId() : target?.id === ownerId() || target?.role === "admin" || target?.role === "security") throw accessDenied();
  if (target && (target.suspendedAt || target.deletionRequest?.status === "pending")) throw accessDenied();
  const now = new Date();
  const code = randomCode();
  const previous = await StaffGrant.findOne({ university, email });
  if (previous) {
    // Owner rotation invalidates grants made by the prior owner. Never reuse their factors.
    if (previous.issuer.toString() === ownerId()) {
      if (previous.role !== role && (owner || previous.role === "owner")) throw accessDenied();
      if (previous.state === "active" && publicGrant(previous).state === "active") throw changed();
    }
    if (previous.sentAt.getTime() > now.getTime() - 60_000) {
      throw new AppError(429, "Wait a minute before sending another invitation.", "STAFF_COOLDOWN");
    }
  }
  const set = {
    issuer: ownerId(), role, state: "sending" as const, sentAt: now, inviteHash: digest(code),
    inviteExpiresAt: new Date(now.getTime() + 86_400_000),
    ...(owner ? {} : { accessUntil: new Date(now.getTime() + days * 86_400_000) }),
    ...(target ? { account: target._id } : {}),
  };
  const grant = previous
    ? await StaffGrant.findOneAndUpdate({ _id: previous._id, version: previous.version, state: previous.state }, {
      $set: set, $inc: { version: 1 },
      $unset: { factor: 1, recoveryHashes: 1, lastStep: 1, ...(!target && { account: 1 }), ...(owner && { accessUntil: 1 }) },
    }, { returnDocument: "after" })
    : await StaffGrant.create({ university, email, ...set, version: 1 });
  if (!grant) throw changed();
  const sending = { _id: grant._id, version: grant.version, state: "sending" as const };
  try {
    await sendStaffInvitation(email, code, role);
  } catch (issue) {
    await StaffGrant.updateOne(sending, { $set: { state: "failed" }, $unset: { inviteHash: 1 } });
    await recordAccess(actor, grant, "delivery_failed");
    throw issue;
  }
  const pending = await StaffGrant.findOneAndUpdate(sending, { $set: { state: "pending" } }, { returnDocument: "after" });
  if (!pending) throw changed();
  await recordAccess(actor, pending, "invited");
  return publicGrant(pending);
}

export async function changeGrant(actor: Actor, id: string, version: number, action: "admin" | "security" | "revoke", reason: string) {
  if (actor.staff?.role !== "owner" || actor.userId !== ownerId()) throw accessDenied();
  const revoke = action === "revoke";
  const filter = {
    _id: id, university: actor.universityId, issuer: ownerId(), version,
    role: { $in: ["admin", "security"] as const }, account: { $ne: ownerId() },
    ...(revoke ? { state: { $ne: "revoked" as const } } : { state: "active" as const, accessUntil: { $gt: new Date() } }),
  };
  const grant = await StaffGrant.findOneAndUpdate(filter, {
    $inc: { version: 1 },
    ...(revoke ? {
      $set: { state: "revoked" },
      $unset: { factor: 1, recoveryHashes: 1, lastStep: 1, inviteHash: 1 },
    } : { $set: { role: action } }),
  }, { returnDocument: "before" });
  if (!grant) throw changed();
  // The old version can no longer grant access, even if session cleanup fails.
  await recordAccess(actor, grant, revoke ? "revoked" : "assigned_" + action, reason);
  if (grant.account && grant.state === "active") await revokeAccountSessions(grant.account);
}
