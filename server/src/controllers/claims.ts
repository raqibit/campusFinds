import { env } from "../config/env.js";
import { embedText } from "../services/local-ai.js";
import { compareClues, privateModelAllowed } from "../services/ownership.js";
import { Types } from "mongoose";
import { createHash } from "node:crypto";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Notification } from "../models/notification.js";
import { Claim } from "../models/claim.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { getObjectMetadata } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";

const claimSchema = z.object({
  matchId: z.string().min(1),
  privateMark: z.string().trim().max(200).optional(),
  privateDetail: z.string().trim().min(10).max(1500),
  proofKeys: z.array(z.string().trim().min(1).max(500)).max(5).default([]),
  proofUrls: z.array(z.string().url()).max(0).default([]),
});

export const submitClaim = asyncRoute(async (request, response) => {
  const input = claimSchema.parse(request.body);
  const match = await Match.findOne({ _id: input.matchId, university: request.auth!.universityId }).lean();
  if (!match) throw new AppError(404, "Match not found.", "MATCH_NOT_FOUND");
  if (match.status === "approved" || match.status === "rejected") {
    throw new AppError(409, "This match is no longer accepting claims.", "MATCH_CLOSED");
  }
  const lostReport = await Report.findOne({ _id: match.lostReport, university: request.auth!.universityId }).select("reporter category status +handoverClaim").lean();
  if (!lostReport || lostReport.reporter.toString() !== request.auth!.userId) {
    throw new AppError(403, "Only the owner of the lost report can claim this item.", "FORBIDDEN");
  }
  if (lostReport.handoverClaim || !["open", "matched", "claimed"].includes(lostReport.status)) throw new AppError(409, "This report is closed.", "REPORT_CLOSED");
  const evidenceMetadata = await Promise.all(input.proofKeys.map(async (key) => {
    if (!isSafeUploadKey(key, "claim-evidence", request.auth!.userId)) {
      throw new AppError(403, "This evidence upload does not belong to your account.", "EVIDENCE_UPLOAD_FORBIDDEN");
    }
    return getObjectMetadata(key);
  }));
  if (evidenceMetadata.some((metadata) =>
    !metadata.contentType ||
    !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(metadata.contentType) ||
    !metadata.contentLength || metadata.contentLength > maxUploadBytes,
  )) {
    throw new AppError(422, "One or more evidence files are invalid or too large.", "INVALID_EVIDENCE_UPLOAD");
  }

  const found = await Report.findOne({ _id: match.foundReport, university: request.auth!.universityId }).select("reporter category status +privateDetails +handoverClaim").lean();
  if (!found || found.handoverClaim || !["open", "matched", "claimed"].includes(found.status)) throw new AppError(409, "This report is closed.", "REPORT_CLOSED");
  const infer = env.FEATURE_PRIVATE_CLUE_AI && privateModelAllowed(env.LOCAL_AI_URL)
    ? (value: string) => embedText(value, 1500) : undefined;
  const assessment = {
    version: "ownership-v2", privateMark: input.privateMark,
    clueAgreement: await compareClues(found.privateDetails ?? "", input.privateMark ?? "", input.privateDetail, infer),
    categoryAgreement: match.scoringVersion === "direct-claim" ? null : found.category === lostReport.category,
    hasAttachment: input.proofKeys.length > 0,
  };
  const existingClaim = await Claim.findOne({ match: match._id, claimant: request.auth!.userId })
    .select("+privateDetail +proofUrls +proofKeys +evidenceHistory +reviewNote +assessment");
  if (existingClaim) {
    if (existingClaim.status !== "more_evidence") {
      throw new AppError(409, "You already have a claim for this match.", "CLAIM_EXISTS");
    }
    existingClaim.evidenceHistory.push({
      privateDetail: existingClaim.privateDetail,
      proofUrls: existingClaim.proofUrls,
      proofKeys: existingClaim.proofKeys,
      previousAssessment: existingClaim.assessment,
      submittedAt: existingClaim.updatedAt || existingClaim.createdAt,
    });
    existingClaim.assessment = assessment;
    existingClaim.privateDetail = input.privateDetail;
    existingClaim.proofUrls = input.proofUrls;
    existingClaim.proofKeys = input.proofKeys;
    existingClaim.status = "pending";
    existingClaim.reviewer = null;
    existingClaim.reviewedAt = null;
    existingClaim.reviewNote = undefined;
    await existingClaim.save();
    await Match.updateOne({ _id: match._id, status: { $in: ["suggested", "reviewing"] } }, { status: "reviewing" });
    response.json({ data: { id: existingClaim.id, status: existingClaim.status, createdAt: existingClaim.createdAt } });
    return;
  }

  const competingPairs = await Match.find({ university: request.auth!.universityId, foundReport: match.foundReport,
    _id: { $ne: match._id } }).distinct("_id");
  if (await Claim.exists({ match: { $in: competingPairs }, claimant: request.auth!.userId, status: { $in: ["pending", "more_evidence", "approved"] } })) {
    throw new AppError(409, "You already have an active claim for this item. Open Activity to continue it.", "CLAIM_EXISTS");
  }
  const canonicalId = new Types.ObjectId(createHash("sha256").update(["campusfind/claim/v1", request.auth!.universityId, request.auth!.userId, String(match.foundReport)].join(":")).digest().subarray(0, 12));
  const claim = await Claim.create({
    _id: canonicalId,
    assessment,
    match: match._id,
    claimant: request.auth!.userId,
    privateDetail: input.privateDetail,
    proofUrls: input.proofUrls,
    proofKeys: input.proofKeys,
  }).catch(issue => {
    if (issue instanceof Error && "code" in issue && issue.code === 11000) throw new AppError(409, "You already have a claim for this item. Open Activity to continue.", "CLAIM_EXISTS");
    throw issue;
  });
  // A pending claim protects the finder’s report as well as the loss report.
  const foundStillOpen = await Report.updateOne({ _id: match.foundReport, status: { $in: ["open", "matched", "claimed"] }, handoverClaim: null },
    { $inc: { editRevision: 1 } });
  if (!foundStillOpen.matchedCount) {
    await Claim.deleteOne({ _id: claim._id, status: "pending" });
    throw new AppError(409, "The found report has closed.", "REPORT_CLOSED");
  }
  const active = await Report.updateOne({
    _id: match.lostReport, status: { $in: ["open", "matched", "claimed"] }, handoverClaim: null,
  }, { status: "claimed" });
  if (!active.matchedCount) {
    await Claim.deleteOne({ _id: claim._id, status: "pending" });
    throw new AppError(409, "This report was closed before the claim could be submitted.", "REPORT_CLOSED");
  }
  await Match.updateOne({ _id: match._id, status: { $in: ["suggested", "reviewing"] } }, { status: "reviewing" });
  const dedupeKey = "claim-negotiation:" + claim.id;
  await Notification.updateOne({ user: found.reporter, dedupeKey }, { $setOnInsert: {
    user: found.reporter, dedupeKey, kind: "claim", title: "Someone claimed your found item",
    message: "Open the private conversation to compare details. Ownership still requires review.",
    actionPath: "/chats/" + match._id,
  } }, { upsert: true });
  response.status(201).json({ data: { id: claim.id, status: claim.status, createdAt: claim.createdAt } });
});

export const listMyClaims = asyncRoute(async (request, response) => {
  const query = z.object({
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  }).parse(request.query);
  const claims = await Claim.find({ claimant: request.auth!.userId })
    .select("-privateDetail -proofUrls +reviewNote")
    .populate({ path: "match", populate: [{ path: "lostReport", select: "title category" }, { path: "foundReport", select: "title category" }] })
    .sort({ createdAt: -1, _id: -1 })
    .skip((query.page - 1) * query.limit)
    .limit(query.limit)
    .lean();
  const total = await Claim.countDocuments({ claimant: request.auth!.userId });
  response.json({ data: claims, meta: { page: query.page, limit: query.limit, total } });
});

export const getClaimForMatch = asyncRoute(async (request, response) => {
  if (!Types.ObjectId.isValid(String(request.params.matchId))) throw new AppError(404, "Claim not found.", "CLAIM_NOT_FOUND");
  const claim = await Claim.findOne({ match: request.params.matchId, claimant: request.auth!.userId })
    .select("-privateDetail -proofUrls +reviewNote")
    .populate({ path: "match", populate: [{ path: "lostReport", select: "title category" }, { path: "foundReport", select: "title category" }] })
    .lean();
  response.json({ data: claim });
});

export const getClaim = asyncRoute(async (request, response) => {
  if (!Types.ObjectId.isValid(String(request.params.claimId))) throw new AppError(404, "Claim not found.", "CLAIM_NOT_FOUND");
  const claim = await Claim.findOne({ _id: request.params.claimId, claimant: request.auth!.userId })
    .select("-privateDetail -proofUrls")
    .populate({ path: "match", populate: [{ path: "lostReport", select: "title category" }, { path: "foundReport", select: "title category" }] })
    .lean();
  if (!claim) throw new AppError(404, "Claim not found.", "CLAIM_NOT_FOUND");
  response.json({ data: claim });
});
