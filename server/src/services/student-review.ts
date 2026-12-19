import { Types } from "mongoose";
import { env } from "../config/env.js";
import { restrictionReasons, type RestrictionReason, type AppealReason } from "../config/student-review.js";
import { AppError } from "../lib/errors.js";
import { AuditEvent } from "../models/audit-event.js";
import { User } from "../models/user.js";
import { StaffGrant } from "../models/staff-grant.js";
import { revokeAccountSessions, studentAccessPaused } from "./auth-session.js";
import { hasOpenRecovery } from "./open-recovery.js";
import { eligibleForWorkspace, type Actor } from "./staff-access.js";

export const reviewEnabled = () => env.FEATURE_STAFF_ACCESS && env.FEATURE_STUDENT_REVIEW;
const changed = () => new AppError(409, "This account has changed. Look it up again before deciding.", "REVIEW_CHANGED");
const unavailable = () => new AppError(404, "No eligible student account was found.", "STUDENT_NOT_FOUND");

type RecordWithReview = Pick<InstanceType<typeof User>, "_id" | "fullName" | "email" | "restriction" | "deletionRequest">;
function reviewEvent(actor: string, university: string, id: string, action: string, reviewId: string, days?: number) {
  return AuditEvent.create({
    actor, university, action: "student." + action, targetType: "User", targetId: id, metadata: { reviewId, days },
  });
}

function studentScope(actor: Actor) {
  return {
    university: actor.universityId, role: { $in: ["student", "finder"] as const }, membership: { $ne: "staff" as const },
    verified: true, suspendedAt: null, _id: { $nin: [actor.userId, env.STAFF_OWNER_ID] },
  };
}

function summary(student: RecordWithReview, actor: Actor) {
  const restriction = student.restriction;
  return {
    id: student._id.toString(), fullName: student.fullName, email: student.email,
    pendingDeletion: student.deletionRequest?.status === "pending",
    review: restriction && restriction.until > new Date() ? {
      id: String(restriction.reviewId), until: restriction.until, reason: restriction.reason,
      appeal: restriction.appeal, upheld: Boolean(restriction.upheldAt),
      canUphold: String(restriction.by) !== actor.userId,
    } : null,
  };
}

export async function students(actor: Actor, query: string | undefined, appeals: boolean, page: number) {
  const filter = query
    ? (query.includes("@") ? { email: query.toLowerCase() } : { matricNumber: query.toUpperCase() })
    : { "restriction.until": { $gt: new Date() },
        ...(appeals && { "restriction.appeal": { $exists: true }, "restriction.upheldAt": null }) };
  const records = await User.find({ ...studentScope(actor), ...filter })
    .select("email fullName +restriction +deletionRequest").sort({ "restriction.until": 1, _id: 1 })
    .skip(query ? 0 : (page - 1) * 12).limit(query ? 1 : 13);
  return {
    results: records.slice(0, 12).filter(account => !eligibleForWorkspace(account.id, account.email)).map(account => summary(account, actor)),
    hasMore: records.length > 12,
  };
}

export async function suspend(actor: Actor, id: string, reason: RestrictionReason, days: number) {
  const now = new Date();
  const filter = {
    ...studentScope(actor), $and: [{ _id: id }], "deletionRequest.status": { $ne: "pending" as const },
    $or: [{ restriction: null }, { "restriction.until": { $lte: now } }],
  };
  const account = await User.findOne(filter).select("email");
  if (!account || eligibleForWorkspace(id, account.email)) throw unavailable();
  if (await StaffGrant.exists({ university: actor.universityId, account: id, state: "active" })) throw unavailable();
  if (await hasOpenRecovery(id, actor.universityId)) {
    throw new AppError(409, "Resolve the active recovery case before suspending this account.", "REVIEW_ACTIVE_CASE");
  }
  const reviewId = new Types.ObjectId();
  const updated = await User.findOneAndUpdate({ ...filter, email: account.email }, {
    $set: { restriction: { reviewId, by: actor.userId, until: new Date(now.getTime() + days * 86400000), reason } },
  }, { returnDocument: "after", runValidators: true }).select("email fullName +restriction +deletionRequest");
  if (!updated) throw changed();
  await Promise.all([
    revokeAccountSessions(id),
    reviewEvent(actor.userId, actor.universityId, id, "suspended", String(reviewId), days),
  ]);
  return summary(updated, actor);
}

export async function resolveReview(actor: Actor, id: string, reviewId: string, decision: "restore" | "uphold") {
  const filter = {
    ...studentScope(actor), $and: [{ _id: id }], "restriction.reviewId": reviewId, "restriction.until": { $gt: new Date() },
    ...(decision === "uphold" && { "restriction.by": { $ne: actor.userId }, "restriction.appeal": { $exists: true }, "restriction.upheldAt": null }),
  };
  const user = await User.findOneAndUpdate(filter, decision === "restore"
    ? { $unset: { restriction: 1 } }
    : { $set: { "restriction.upheldAt": new Date() } },
  { returnDocument: "after" }).select("email fullName +restriction +deletionRequest");
  if (!user) throw changed();
  await reviewEvent(actor.userId, actor.universityId, id, decision === "restore" ? "restored" : "restriction_confirmed", reviewId);
  return summary(user, actor);
}

export function checkStudentAccess(restriction: RecordWithReview["restriction"]) {
  if (!restriction || !studentAccessPaused(restriction.until)) return;
  const date = restriction.until.toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
  const reason = restrictionReasons[restriction.reason as RestrictionReason];
  const status = restriction.upheldAt ? "A reviewer confirmed this decision." : restriction.appeal ? "Your appeal is pending." : "You can appeal here.";
  throw new AppError(403, "Account paused until " + date + " WAT. " + reason + ". " + status,
    restriction.appeal ? "REVIEW_SUBMITTED" : "ACCOUNT_RESTRICTED");
}

export async function appeal(id: string, university: string, basis: AppealReason) {
  const student = await User.findOneAndUpdate({
    _id: id, university, verified: true, suspendedAt: null, "restriction.until": { $gt: new Date() },
    "restriction.appeal": { $exists: false },
  }, { $set: { "restriction.appeal": basis } }, { returnDocument: "after", runValidators: true }).select("+restriction");
  if (!student?.restriction) throw changed();
  await reviewEvent(id, university, id, "appealed", String(student.restriction.reviewId));
}
