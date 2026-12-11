import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { AppError, asyncRoute } from "../lib/errors.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import { Report } from "../models/report.js";
import { Notification } from "../models/notification.js";
import { User } from "../models/user.js";
import { Match } from "../models/match.js";
import { staleEventFilter } from "../services/report-archive.js";
const router = Router();
router.use(requireAuth);

router.get("/", requireAdmin, asyncRoute(async (req, res) => {
  const { queue, page } = z.object({ queue: z.enum(["flagged", "appealed", "overdue", "reviewed", "delivery"]), page: z.coerce.number().int().min(1).max(500).default(1) }).parse(req.query);
  const university = req.auth!.universityId;
  if (queue === "delivery") {
    const rows = await Notification.aggregate([
      { $match: { pushFailedAt: { $type: "date" } } },
      { $lookup: { from: User.collection.name, localField: "user", foreignField: "_id", as: "recipient" } },
      { $match: { "recipient.university": new Types.ObjectId(university) } },
      { $sort: { updatedAt: -1, _id: -1 } }, { $skip: (page - 1) * 25 }, { $limit: 25 },
      { $project: { title: 1, failedAt: "$pushFailedAt", attempts: "$pushAttempts", status: { $literal: "Push delivery attempt failed" } } },
    ]);
    res.json({ data: rows }); return;
  }
  const filter: Record<string, unknown> = queue === "overdue" ? { university, isSample: { $ne: true }, status: { $in: ["open", "matched"] }, ...staleEventFilter() } : { university, moderationState: queue };
  const rows = await Report.find(filter).select("title status +moderationHistory").sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * 25).limit(25).lean();
  res.json({ data: rows });
}));

router.post("/:id", asyncRoute(async (req, res) => {
  const { action, reason } = z.object({ action: z.enum(["flag", "appeal", "reject", "restore", "dismiss"]), reason: z.string().trim().min(5).max(500) }).parse(req.body);
  const { userId, universityId, role } = req.auth!;
  const report = await Report.findOne({ _id: req.params.id, university: universityId }).select("+moderationState +moderationHistory");
  if (!report || report.isSample) throw new AppError(404, "Report unavailable.", "REPORT_NOT_FOUND");
  if (action === "appeal" && String(report.reporter) !== userId) throw new AppError(403, "Only the reporter can appeal.", "FORBIDDEN");
  if (!["flag", "appeal"].includes(action) && role !== "admin") throw new AppError(403, "Administrator access required.", "FORBIDDEN");
  const active = ["open", "matched"].includes(report.status);
  const queue = report.moderationState;
  const allowed = action === "flag" ? active && queue !== "flagged" :
    action === "appeal" ? report.status === "rejected" && queue !== "appealed" :
    action === "restore" ? queue === "appealed" && report.status === "rejected" :
    action === "reject" ? active || queue === "appealed" : queue === "flagged";
  if (!allowed) throw new AppError(409, "Refresh this report to see its current review status.", "REVIEW_CHANGED");
  const previous = report.status;
  const next = action === "reject" ? "rejected" : action === "restore" ? "open" : previous;
  if (action === "reject" && await Match.exists({ university: universityId, status: "approved", $or: [{ lostReport: report._id }, { foundReport: report._id }] })) throw new AppError(409, "An approved handover is linked to this report.", "ACTIVE_HANDOVER");
  const state = action === "flag" ? "flagged" : action === "appeal" ? "appealed" : "reviewed";
  const updated = await Report.updateOne({ _id: report._id, university: universityId, status: previous, handoverClaim: null, moderationState: queue ?? null, __v: report.__v },
    { $set: { status: next, moderationState: state }, $inc: { __v: 1 }, $push: { moderationHistory: { actor: userId, action, at: new Date(), reason, previous, next } } });
  if (!updated.modifiedCount) throw new AppError(409, "Another review changed this report. Refresh and try again.", "REVIEW_CHANGED");
  res.status(204).end();
}));
export default router;
