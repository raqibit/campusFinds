import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { AppError, asyncRoute } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { StaffGrant } from "../models/staff-grant.js";
import { UserSession } from "../models/user-session.js";
import { AuditEvent } from "../models/audit-event.js";
import { ForumFlag } from "../models/forum-flag.js";
import { User } from "../models/user.js";
import { MatchingJob } from "../models/matching-job.js";
import { Types } from "mongoose";
import { inspectReportVisibility } from "../services/report-visibility.js";
import { env } from "../config/env.js";
import { accessDenied, changeGrant, invite, ownerId, publicGrant } from "../services/staff-access.js";
import { finishSetup, ownGrant, staffAccount, startSetup, unlock } from "../services/staff-enrolment.js";
import studentReview from "./student-review.js";

const router = Router();
router.use(requireAuth);
router.use("/students", studentReview);
const limited = (limit: number) => rateLimit({
  windowMs: 15 * 60_000, limit, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, skipSuccessfulRequests: true,
  message: { error: { code: "STAFF_RATE_LIMITED", message: "Too many attempts. Wait 15 minutes and try again." } },
});
const attempts = limited(6);
const deliveries = rateLimit({
  windowMs: 60 * 60_000, limit: 12, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "STAFF_INVITE_LIMIT", message: "Invitation limit reached. Try again in an hour." } },
});
const ownerOnly: RequestHandler = (request, _response, next) => {
  if (request.auth!.userId !== ownerId() || request.auth!.staff?.role !== "owner") return next(accessDenied());
  next();
};

const password = z.string().min(1).max(128).refine(value => Buffer.byteLength(value, "utf8") <= 72);
const code = z.string().trim().regex(/^\d{6}$/);

router.get("/me", asyncRoute(async (request, response) => {
  const actor = request.auth!;
  const email = await staffAccount(actor);
  const grant = await StaffGrant.findOne(ownGrant(actor, email));
  response.json({ data: {
    email, owner: actor.userId === ownerId(), grant: grant ? publicGrant(grant) : null,
    unlockedUntil: actor.staff?.until ?? null,
    remainingMs: actor.staff ? Math.max(0, actor.staff.until.getTime() - Date.now()) : 0,
    studentReview: env.FEATURE_STUDENT_REVIEW && (actor.staff?.role === "owner" || actor.staff?.role === "admin"),
  } });
}));

router.post("/owner-invite", attempts, deliveries, asyncRoute(async (request, response) => {
  const actor = request.auth!;
  if (actor.userId !== ownerId()) throw accessDenied();
  const input = z.object({ password }).strict().parse(request.body);
  const email = await staffAccount(actor, input.password);
  response.status(201).json({ data: await invite(actor, email, "owner", 0) });
}));

router.post("/setup", attempts, asyncRoute(async (request, response) => {
  const input = z.object({
    password, code: z.string().trim().toLowerCase().regex(/^[a-f0-9]{24}$/), recovery: z.boolean(),
  }).strict().parse(request.body);
  response.json({ data: await startSetup(request.auth!, input) });
}));

router.post("/activate", attempts, asyncRoute(async (request, response) => {
  const input = z.object({
    token: z.string().min(1).max(1024), expires: z.number().int().positive(), recovery: z.boolean(), code,
  }).strict().parse(request.body);
  response.json({ data: await finishSetup(request.auth!, input, response) });
}));

router.post("/unlock", attempts, asyncRoute(async (request, response) => {
  const input = z.object({ password, code }).strict().parse(request.body);
  response.json({ data: await unlock(request.auth!, input, response) });
}));

router.post("/lock", asyncRoute(async (request, response) => {
  const { sessionId, userId } = request.auth!;
  await UserSession.updateOne({ _id: sessionId, user: userId }, {
    $unset: { staffGrant: 1, staffVersion: 1, staffUntil: 1 },
  });
  response.status(204).end();
}));

router.get("/report-health", ownerOnly, limitedScan(), asyncRoute(async (request, response) => {
  const db = User.db.db;
  if (!db) throw new AppError(503, "Report checks are unavailable.", "DATABASE_UNAVAILABLE");
  const counts = await inspectReportVisibility(db, {
    university: new Types.ObjectId(request.auth!.universityId), maxTimeMS: 8000,
  });
  response.json({ data: {
    counts, sampledItemsHidden: env.NODE_ENV === "production", checkedAt: new Date(),
  } });
}));

function limitedScan() {
  return rateLimit({
    windowMs: 60_000, limit: 2, keyGenerator: request => request.auth!.userId,
    standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: { code: "REPORT_SCAN_LIMIT", message: "Wait a minute before checking reports again." } },
  });
}

router.get("/operations", ownerOnly, asyncRoute(async (request, response) => {
  const university = new Types.ObjectId(request.auth!.universityId);
  const [deletions, flags, failedInvites, jobs] = await Promise.all([
    User.countDocuments({ university, "deletionRequest.status": "pending" }),
    ForumFlag.countDocuments({ university, status: "open" }),
    StaffGrant.countDocuments({ university, issuer: ownerId(), state: "failed" }),
    MatchingJob.aggregate<{ _id: string; count: number }>([
      { $match: { status: { $in: ["pending", "failed"] } } },
      { $lookup: { from: "reports", localField: "report", foreignField: "_id",
        pipeline: [{ $match: { university, isSample: { $ne: true } } }, { $project: { _id: 1 } }], as: "item" } },
      { $match: { "item.0": { $exists: true } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  response.json({ data: {
    checkedAt: new Date(), deletions, flags, failedInvites,
    pending: jobs.find(job => job._id === "pending")?.count ?? 0,
    failed: jobs.find(job => job._id === "failed")?.count ?? 0,
  } });
}));

router.get("/team", ownerOnly, asyncRoute(async (request, response) => {
  const { page } = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).parse(request.query);
  const university = request.auth!.universityId;
  const [people, events] = await Promise.all([
    StaffGrant.find({ university, issuer: ownerId(), role: { $ne: "owner" } })
      .sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * 15).limit(16),
    AuditEvent.find({ university, targetType: "StaffGrant" }).sort({ createdAt: -1 }).limit(10)
      .select("action targetId createdAt metadata.reason").lean(),
  ]);
  response.json({ data: {
    members: people.slice(0, 15).map(publicGrant), hasMore: people.length > 15,
    events: events.map(event => ({
      id: event._id, action: event.action, target: event.targetId, time: event.createdAt, reason: event.metadata?.reason,
    })),
  } });
}));

router.post("/invitations", ownerOnly, deliveries, asyncRoute(async (request, response) => {
  const input = z.object({
    email: z.string().trim().toLowerCase().email().max(254), role: z.enum(["admin", "security"]),
    days: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]),
  }).strict().parse(request.body);
  response.status(201).json({ data: await invite(request.auth!, input.email, input.role, input.days) });
}));

router.patch("/team/:id", ownerOnly, asyncRoute(async (request, response) => {
  const id = z.string().regex(/^[a-f\d]{24}$/i).parse(request.params.id);
  const input = z.object({
    version: z.number().int().positive(), action: z.enum(["revoke", "admin", "security"]),
    reason: z.enum(["assignment", "end", "review", "correction"]),
  }).strict().parse(request.body);
  await changeGrant(request.auth!, id, input.version, input.action, input.reason);
  response.status(204).end();
}));

export default router;
