import { z } from "zod";
import { Types } from "mongoose";
import { asyncRoute } from "../lib/errors.js";
import { Claim } from "../models/claim.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";

type CaseReport = { _id: Types.ObjectId; title: string; reporter: Types.ObjectId; status: string; createdAt?: Date; happenedAt?: Date | null };

function actionForCase(context: {
  status: string;
  role: "owner" | "finder";
  claimStatus?: string;
  handover?: { completedAt?: Date | null; confirmedAt?: Date | null; pickupHours?: string | null };
  closed: boolean;
}) {
  if (context.handover?.completedAt || context.status === "rejected" || context.closed) {
    return { stage: context.handover?.completedAt ? "returned" : "closed",
      action: context.handover ? "handover" : context.claimStatus && context.role === "owner" ? "claim" : "match",
      needsAttention: false } as const;
  }
  if (context.handover) {
    return { stage: "handover", action: "handover",
      needsAttention: context.handover.pickupHours ? context.role === "owner" : !context.handover.confirmedAt } as const;
  }
  if (context.claimStatus === "more_evidence") {
    return { stage: "more_evidence", action: context.role === "owner" ? "claim" : "match", needsAttention: context.role === "owner" } as const;
  }
  if (context.claimStatus === "rejected") {
    return { stage: "closed", action: context.role === "owner" ? "claim" : "match", needsAttention: false } as const;
  }
  if (context.claimStatus) {
    return { stage: "review", action: context.role === "owner" ? "claim" : "match", needsAttention: false } as const;
  }
  return { stage: "match", action: "match", needsAttention: context.role === "owner" } as const;
}

export const getAttention = asyncRoute(async (request, response) => {
  const user = new Types.ObjectId(request.auth!.userId);
  const university = new Types.ObjectId(request.auth!.universityId);
  const reportIds = await Report.find({ reporter: user, university, status: { $nin: ["archived", "returned", "rejected"] } }).distinct("_id");
  if (!reportIds.length) {
    response.json({ data: { needsAttention: false, ...(request.query.detail === "true" && { next: null }) } });
    return;
  }
  const [active] = await Match.aggregate([
    { $match: { university, $nor: [{ scoringVersion: "direct-claim", status: "suggested" }], status: { $ne: "rejected" }, $or: [{ lostReport: { $in: reportIds } }, { foundReport: { $in: reportIds } }] } },
    { $lookup: { from: Report.collection.name, localField: "lostReport", foreignField: "_id", pipeline: [{ $project: { reporter: 1, university: 1, status: 1, title: 1 } }], as: "lost" } },
    { $lookup: { from: Report.collection.name, localField: "foundReport", foreignField: "_id", pipeline: [{ $project: { university: 1, status: 1, title: 1 } }], as: "found" } },
    { $unwind: "$lost" }, { $unwind: "$found" },
    { $match: { "lost.university": university, "found.university": university, "lost.status": { $nin: ["archived", "returned", "rejected"] }, "found.status": { $nin: ["archived", "returned", "rejected"] } } },
    { $set: { isOwner: { $eq: ["$lost.reporter", user] } } },
    { $lookup: { from: Claim.collection.name, localField: "_id", foreignField: "match", let: { owner: "$lost.reporter" },
      pipeline: [{ $match: { $expr: { $eq: ["$claimant", "$$owner"] } } }, { $project: { status: 1 } }], as: "claim" } },
    { $unwind: { path: "$claim", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: Handover.collection.name, localField: "claim._id", foreignField: "claim", as: "handover" } },
    { $unwind: { path: "$handover", preserveNullAndEmptyArrays: true } },
    { $match: { $or: [
      { "handover._id": { $exists: false }, isOwner: true, "claim.status": { $in: [null, "more_evidence"] } },
      { "claim.status": "approved", "handover._id": { $exists: true }, "handover.completedAt": null, $or: [
        { isOwner: true, "handover.ownerConfirmedAt": null },
        { isOwner: false, "handover.finderConfirmedAt": null, "handover.pickupHours": null },
      ] },
    ] } },
    { $set: { priority: { $cond: [{ $eq: ["$claim.status", "more_evidence"] }, 1, { $cond: [{ $ifNull: ["$handover._id", false] }, 2, 3] }] } } },
    { $sort: { priority: 1, "handover.scheduledFor": 1, score: -1, updatedAt: -1, _id: -1 } },
    { $limit: 1 }, { $project: {
      title: { $cond: ["$isOwner", "$lost.title", "$found.title"] },
      kind: { $arrayElemAt: [["match", "evidence", "handover", "match"], "$priority"] },
      actionId: { $switch: { branches: [
        { case: { $eq: ["$priority", 1] }, then: "$claim._id" },
        { case: { $eq: ["$priority", 2] }, then: "$handover._id" },
      ], default: "$_id" } },
    } },
  ]);
  response.set("Cache-Control", "private, no-store");
  response.json({ data: { needsAttention: Boolean(active), ...(request.query.detail === "true" && {
    next: active ? { title: active.title, kind: active.kind, id: active.actionId } : null,
  }) } });
});

export const listCases = asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const { page, limit, reportId } = z.object({
    reportId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(25).default(10),
  }).parse(request.query);
  const reportIds = await Report.find({ reporter: userId, university: universityId, ...(reportId && { _id: reportId }) }).distinct("_id");
  const filter = { university: universityId, $nor: [{ scoringVersion: "direct-claim", status: "suggested" as const }], $or: [{ lostReport: { $in: reportIds } }, { foundReport: { $in: reportIds } }] };
  const [matches, total] = await Promise.all([
    Match.find(filter).select("lostReport foundReport status score createdAt updatedAt")
      .populate<{ lostReport: CaseReport | null; foundReport: CaseReport | null }>([
        { path: "lostReport", select: "title reporter status", match: { university: universityId } },
        { path: "foundReport", select: "title reporter status createdAt happenedAt", match: { university: universityId } },
      ])
      .sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Match.countDocuments(filter),
  ]);
  const claims = await Claim.find({ match: { $in: matches.map((match) => match._id) } })
    .select("match claimant status createdAt reviewedAt").lean();
  const claimsByPair = new Map(claims.map((claim) => [claim.match.toString() + ":" + claim.claimant.toString(), claim]));
  const handovers = await Handover.find({ claim: { $in: claims.filter((claim) => claim.status === "approved").map((claim) => claim._id) } })
    .select("claim scheduledFor handoverPoint ownerConfirmedAt finderConfirmedAt completedAt pickupHours createdAt pickupReceivedAt").lean();
  const handoversByClaim = new Map(handovers.map((handover) => [handover.claim.toString(), handover]));

  const data = matches.flatMap((match) => {
    const { lostReport: lost, foundReport: found } = match;
    if (!lost || !found) return [];
    const role = lost.reporter.toString() === userId ? "owner" : "finder";
    if (role === "finder" && found.reporter.toString() !== userId) return [];
    const claim = claimsByPair.get(match._id.toString() + ":" + lost.reporter.toString());
    const handover = claim && handoversByClaim.get(claim._id.toString());
    const confirmedAt = role === "owner" ? handover?.ownerConfirmedAt : handover?.finderConfirmedAt;
    const closed = [lost.status, found.status].some((status) => ["archived", "returned", "rejected"].includes(status));
    return [{
      id: match._id,
      title: (role === "owner" ? lost : found).title,
      role,
      score: match.score,
      matchStatus: match.status,
      discoveryDate: found.happenedAt?.toISOString().slice(0, 10),
      foundReportedAt: found.createdAt,
      matchedAt: match.createdAt,
      claim: claim ? {
        ...(role === "owner" ? { id: claim._id } : {}),
        status: claim.status,
        submittedAt: claim.createdAt,
        reviewedAt: claim.reviewedAt,
      } : undefined,
      handover: handover ? {
        id: handover._id,
        arrangedAt: handover.createdAt,
        receivedAt: handover.pickupReceivedAt,
        scheduledFor: handover.scheduledFor,
        point: handover.handoverPoint,
        pickupHours: handover.pickupHours,
        confirmedAt,
        completedAt: handover.completedAt,
      } : undefined,
      ...actionForCase({
        status: match.status, role, claimStatus: claim?.status, closed,
        ...(handover ? { handover: { completedAt: handover.completedAt, pickupHours: handover.pickupHours, confirmedAt } } : {}),
      }),
    }];
  });
  response.set("Cache-Control", "private, no-store");
  response.json({ data, meta: { page, limit, total } });
});
