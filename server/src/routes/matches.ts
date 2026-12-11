import { Types } from "mongoose";
import { Router } from "express";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { Claim } from "../models/claim.js";
import { scoreReports } from "../services/matching.js";
import { matchFeedbackReasons } from "../config/match-feedback.js";

const router = Router();
router.use(requireAuth);

router.post("/compare", asyncRoute(async (request, response) => {
  const id = z.string().regex(/^[a-f\d]{24}$/i);
  const { lostId, foundId } = z.object({ lostId: id, foundId: id }).parse(request.body);
  const { universityId: university, userId } = request.auth!;
  const available = { university, isSample: { $ne: true }, status: { $in: ["open", "matched", "claimed"] as const }, handoverClaim: null };
  const [lost, found] = await Promise.all([
    Report.findOne({ _id: lostId, reporter: userId, type: "lost", ...available }).lean(),
    Report.findOne({ _id: foundId, reporter: { $ne: userId }, type: "found", ...available }).lean(),
  ]);
  if (!lost || !found) throw new AppError(404, "Choose one of your active lost reports and an available found item.", "CLAIM_REPORT_UNAVAILABLE");
  if (lost.category !== found.category) throw new AppError(422, "Choose a lost report in the same category as this found item.", "CLAIM_CATEGORY_MISMATCH");
  const pair = { lostReport: lost._id, foundReport: found._id, university };
  const score = scoreReports({ ...lost, location: lost.location ?? { label: "", unknown: true } },
    { ...found, location: found.location ?? { label: "", unknown: true } }, "available-evidence-v2");
  const match = await Match.findOneAndUpdate(pair, { $setOnInsert: { ...pair, ...score, scoringVersion: "member-selected",
    reasons: ["The owner selected these reports to compare."], imageCompared: false, status: "suggested" } }, { upsert: true, returnDocument: "after" }).lean();
  if (!match || match.status === "rejected") throw new AppError(409, "This comparison has already been closed.", "MATCH_CLOSED");
  response.json({ data: { id: match._id } });
}));

router.get(
  "/my",
  asyncRoute(async (request, response) => {
    const query = z.object({
      page: z.coerce.number().int().positive().max(500).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(25),
    }).parse(request.query);
    const reportIds = await Report.find({ reporter: request.auth!.userId, university: request.auth!.universityId }).distinct("_id");
    const filter = {
      $or: [{ lostReport: { $in: reportIds } }, { foundReport: { $in: reportIds } }],
      status: { $in: ["suggested", "reviewing", "approved"] as const },
      university: new Types.ObjectId(request.auth!.universityId),
    };
    const [page] = await Match.aggregate([
      { $match: filter },
      ...["lostReport", "foundReport"].flatMap(path => [
        { $lookup: { from: Report.collection.name, localField: path, foreignField: "_id", as: path, pipeline: [{ $project: { status: 1 } }] } },
        { $unwind: "$" + path },
        { $match: { [path + ".status"]: { $ne: "rejected" } } },
      ]),
      { $sort: { score: -1, createdAt: -1, _id: -1 } },
      { $facet: { rows: [{ $skip: (query.page - 1) * query.limit }, { $limit: query.limit }, { $project: { _id: 1 } }], count: [{ $count: "total" }] } },
    ]);
    const matches = await Match.find({ _id: { $in: page.rows.map((row: { _id: Types.ObjectId }) => row._id) } })
      .populate("lostReport", "title category publicDescription attributes location happenedAt timeWindow imageUrls photoKinds reporter status")
      .populate("foundReport", "title category publicDescription attributes location happenedAt timeWindow imageUrls photoKinds reporter status")
      .sort({ score: -1, createdAt: -1, _id: -1 })
      .lean();
    const total = page.count[0]?.total || 0;
    response.json({ data: matches, meta: { page: query.page, limit: query.limit, total } });
  }),
);

router.get(
  "/:matchId",
  asyncRoute(async (request, response) => {
    const match = await Match.findOne({ _id: request.params.matchId, university: request.auth!.universityId })
      .populate("lostReport", "title category publicDescription attributes location happenedAt timeWindow imageUrls photoKinds reporter status")
      .populate("foundReport", "title category publicDescription attributes location happenedAt timeWindow imageUrls photoKinds reporter status")
      .lean();
    if (!match) throw new AppError(404, "Match not found.", "MATCH_NOT_FOUND");
    const lost = match.lostReport as unknown as { status: string; reporter: { toString(): string } };
    const found = match.foundReport as unknown as { status: string; reporter: { toString(): string } };
    if (!lost || !found || lost.status === "rejected" || found.status === "rejected") throw new AppError(404, "Match unavailable.", "MATCH_NOT_FOUND");
    const participant = [lost.reporter.toString(), found.reporter.toString()].includes(request.auth!.userId);
    if (!participant && request.auth!.role !== "admin") throw new AppError(403, "You cannot view this match.", "FORBIDDEN");
    response.json({ data: match });
  }),
);

router.post(
  "/:matchId/dismiss",
  asyncRoute(async (request, response) => {
    const { reason } = z.object({ reason: z.enum(matchFeedbackReasons).optional() }).strict().parse(request.body ?? {});
    const universityId = request.auth!.universityId;
    const match = await Match.findOne({ _id: request.params.matchId, university: universityId })
      .populate("lostReport", "_id reporter status")
      .populate("foundReport", "_id reporter status")
      .lean();
    if (!match) throw new AppError(404, "Match not found.", "MATCH_NOT_FOUND");
    const lost = match.lostReport as unknown as { _id: Types.ObjectId; reporter: { toString(): string }; status: string } | null;
    const found = match.foundReport as unknown as { _id: Types.ObjectId; reporter: { toString(): string }; status: string } | null;
    if (!lost || !found || lost.status === "rejected" || found.status === "rejected") {
      throw new AppError(404, "Match unavailable.", "MATCH_NOT_FOUND");
    }
    const participant = [lost.reporter.toString(), found.reporter.toString()].includes(request.auth!.userId);
    if (!participant && request.auth!.role !== "admin") {
      throw new AppError(403, "You cannot dismiss this match.", "FORBIDDEN");
    }
    if (reason && String(lost.reporter) !== request.auth!.userId) {
      throw new AppError(403, "The owner of the lost report can give feedback on the match.", "MATCH_FEEDBACK_OWNER_REQUIRED");
    }
    if (match.status === "rejected") {
      response.json({ data: { id: match._id, status: "rejected" } });
      return;
    }
    if (match.status !== "suggested") {
      throw new AppError(409, "Matches already in review or approved cannot be dismissed.", "MATCH_DISMISS_LOCKED");
    }
    const existingClaim = await Claim.exists({ match: match._id });
    if (existingClaim) {
      throw new AppError(409, "Matches with an ownership claim cannot be dismissed.", "MATCH_HAS_CLAIM");
    }
    const updated = await Match.findOneAndUpdate(
      { _id: match._id, university: universityId, status: "suggested" },
      { $set: { status: "rejected", ...(reason && { feedback: { reason, recordedAt: new Date() } }) } },
      { returnDocument: "after" },
    ).lean();
    if (!updated) {
      throw new AppError(409, "This match changed before it could be dismissed.", "MATCH_DISMISS_LOCKED");
    }
    await Promise.all([lost._id, found._id].map(async (reportId) => {
      const hasOtherMatch = await Match.exists({
        university: universityId,
        $or: [{ lostReport: reportId }, { foundReport: reportId }],
        status: { $in: ["suggested", "reviewing", "approved"] },
      });
      if (!hasOtherMatch) {
        await Report.updateOne(
          { _id: reportId, university: universityId, status: "matched" },
          { $set: { status: "open" } },
        );
      }
    }));
    response.json({ data: { id: updated._id, status: updated.status } });
  }),
);

export default router;
