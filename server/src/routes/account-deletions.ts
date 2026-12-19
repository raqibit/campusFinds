import { Router } from "express";
import { Belonging } from "../models/belonging.js";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import { CampusFollow } from "../models/campus-follow.js";
import { StudySession } from "../models/study-session.js";
import { Claim } from "../models/claim.js";
import { Handover } from "../models/handover.js";
import { ChatMember, ChatTyping } from "../models/chat-member.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { ReportWatch } from "../models/report-watch.js";
import { PushDevice } from "../models/push-device.js";
import { UserSession } from "../models/user-session.js";
import { User } from "../models/user.js";
import { StaffGrant } from "../models/staff-grant.js";
import { env } from "../config/env.js";

const router = Router();
router.use(requireAuth);
router.use((_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

function requestStatus(value?: { status?: string | null; requestedAt?: Date | null; decidedAt?: Date | null } | null) {
  return { status: value?.status || "none", requestedAt: value?.requestedAt, decidedAt: value?.decidedAt };
}

router.get("/me", asyncRoute(async (request, response) => {
  const user = await User.findById(request.auth!.userId).select("+deletionRequest").lean();
  response.json({ data: requestStatus(user?.deletionRequest) });
}));

router.post("/me", asyncRoute(async (request, response) => {
  const user = await User.findOneAndUpdate({ _id: request.auth!.userId, suspendedAt: null, "deletionRequest.status": { $ne: "pending" } },
    { $set: { deletionRequest: { status: "pending", requestedAt: new Date() } } }, { returnDocument: "after" }).select("+deletionRequest").lean();
  if (!user) throw new AppError(409, "You already have a pending deletion request.", "DELETION_PENDING");
  response.status(201).json({ data: requestStatus(user.deletionRequest) });
}));

router.delete("/me", asyncRoute(async (request, response) => {
  const result = await User.updateOne({ _id: request.auth!.userId, "deletionRequest.status": "pending" }, { $unset: { deletionRequest: 1 } });
  if (!result.modifiedCount) throw new AppError(409, "The deletion request is no longer pending.", "DELETION_CHANGED");
  response.status(204).end();
}));

router.get("/", requireAdmin, asyncRoute(async (request, response) => {
  const { page } = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).parse(request.query);
  const users = await User.find({ university: request.auth!.universityId, "deletionRequest.status": "pending" })
    .select("fullName email +deletionRequest").sort({ "deletionRequest.requestedAt": 1, _id: 1 }).skip((page - 1) * 20).limit(21).lean();
  response.json({ data: users.slice(0, 20).map((user) => ({
    id: user._id, fullName: user.fullName, email: user.email, requestedAt: user.deletionRequest?.requestedAt,
  })), meta: { hasMore: users.length > 20 } });
}));

router.patch("/:id", requireAdmin, asyncRoute(async (request, response) => {
  const id = z.string().regex(/^[a-f\d]{24}$/i).parse(request.params.id).toLowerCase();
  const { status } = z.object({ status: z.enum(["approved", "declined"]) }).strict().parse(request.body);
  const { universityId, userId } = request.auth!;
  if (id === userId) throw new AppError(403, "A different administrator must review your request.", "SELF_REVIEW_FORBIDDEN");
  const filter = { _id: id, university: universityId, "deletionRequest.status": "pending" as const };
  const account = await User.findOne(filter).select("_id +deletionRequest").lean();
  if (!account) throw new AppError(409, "The deletion request is no longer pending.", "DELETION_CHANGED");

  if (status === "approved") {
    if (env.FEATURE_STAFF_ACCESS && (id === env.STAFF_OWNER_ID ||
        await StaffGrant.exists({ university: universityId, account: id, state: "active" }))) {
      throw new AppError(409, "Remove management access before reviewing account deletion.", "STAFF_ACCESS_ACTIVE");
    }
    const reports = await Report.find({ reporter: id, university: universityId }).distinct("_id");
    const matches = await Match.find({ university: universityId, $or: [{ lostReport: { $in: reports } }, { foundReport: { $in: reports } }] }).distinct("_id");
    const claimScope = { $or: [{ claimant: id }, { match: { $in: matches } }] };
    const [pending, approved] = await Promise.all([
      Claim.exists({ ...claimScope, status: { $in: ["pending", "more_evidence"] } }),
      Claim.find({ ...claimScope, status: "approved" }).distinct("_id"),
    ]);
    if (pending || await Handover.exists({ claim: { $in: approved }, completedAt: null })) {
      throw new AppError(409, "Resolve the active recovery case before approving deletion.", "DELETION_ACTIVE_CASE");
    }
  }

  const decision = { "deletionRequest.status": status, "deletionRequest.decidedAt": new Date(), "deletionRequest.decidedBy": userId };
  const update = status === "approved" ? {
    $set: { ...decision, verified: false, suspendedAt: new Date(), fullName: "Deleted account", email: `${id}@deleted.campusfind.invalid`, matricNumber: `DELETED-${id}`, matricVerified: false },
    $unset: { passwordHash: 1, identities: 1, profile: 1, profileBanner: 1, studyGoalMinutes: 1, pushPreferences: 1 },
  } : { $set: decision };
  const result = await User.updateOne({ ...filter, "deletionRequest.requestedAt": account.deletionRequest?.requestedAt }, update);
  if (!result.modifiedCount) throw new AppError(409, "The deletion request has changed. Reload the queue.", "DELETION_CHANGED");
  if (status === "approved") {
    // The account stops authenticating as soon as the identifying fields are removed.
    await Promise.allSettled([
      UserSession.deleteMany({ user: id }),
      PushDevice.deleteMany({ user: id }),
      CampusFollow.deleteMany({ university: request.auth!.universityId, $or: [{ follower: id }, { member: id }] }),
      StudySession.deleteMany({ university: request.auth!.universityId, user: id }),
      ReportWatch.deleteMany({ university: request.auth!.universityId, user: id }),
      Belonging.deleteMany({ university: request.auth!.universityId, owner: id }),
      ChatTyping.deleteMany({ university: request.auth!.universityId, user: id }),
      ChatMember.deleteMany({ university: request.auth!.universityId, user: id }),
    ]);
  }
  response.status(204).end();
}));

export default router;
