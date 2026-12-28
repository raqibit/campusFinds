import { Notification } from "../models/notification.js";
import { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Claim } from "../models/claim.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { activeDirectClaim, recoveryTransaction } from "../services/recovery-scope.js";
import { getObjectMetadata } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";

const claimSchema = z.object({
  matchId: z.string().regex(/^[a-f0-9]{24}$/i),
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
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const clue = normalize(found.privateDetails || "");
  const mark = normalize(input.privateMark || "");
  const full = normalize(input.privateDetail);
  const assessment = {
    version: "ownership-v1", privateMark: input.privateMark,
    clueAgreement: clue && (clue === full || clue === mark) ? "Exact private clue" : "Compare private clues manually",
    detailAgrees: Boolean(clue && clue === full),
    markAgrees: Boolean(clue && clue === mark),
    categoryAgreement: found.category === lostReport.category, hasAttachment: input.proofKeys.length > 0,
  };
  const university = request.auth!.universityId;
  const claimant = lostReport.reporter;
  const reports = [match.lostReport, match.foundReport];
  const result = await recoveryTransaction(async session => {
    const options = { session: session ?? undefined };
    const existing = await Claim.findOne({match: match._id, claimant})
      .select("+privateDetail +proofUrls +proofKeys +evidenceHistory +reviewNote +assessment").session(session);
    if (existing && existing.status !== "more_evidence") {
      throw new AppError(409, "You already have a claim for this match.", "CLAIM_EXISTS");
    }
    if (!existing && await activeDirectClaim(university,reports,{claimant,finder:found.reporter}).session(session)) {
      throw new AppError(409, "Open your existing case in Activity to track this claim.", "CLAIM_EXISTS");
    }
    const open = { university, status: { $in: ["open", "matched", "claimed"] as const }, handoverClaim: null, trashedAt:null };
    // Write both report versions to serialize with direct submissions, edits
    // and reservations. Abort the whole change if either report is stale.
    const touched = await Report.updateMany({ _id: { $in: reports }, ...open }, { $inc:{editRevision:1} }, options);
    if(touched.matchedCount !== 2) throw new AppError(409, "A report has closed.", "REPORT_CLOSED");
    const reviewing = await Match.updateOne(
      { _id: match._id, university, status: { $in: ["suggested", "reviewing"] } },
      { status: "reviewing" }, options,
    );
    if(!reviewing.matchedCount) throw new AppError(409, "This match has closed.", "MATCH_CLOSED");
    const claim = existing ?? new Claim({match:match._id,claimant});
    if (existing) {
      claim.evidenceHistory.push({
        privateDetail: existing.privateDetail, proofUrls: existing.proofUrls,
        proofKeys: existing.proofKeys, previousAssessment: existing.assessment,
        submittedAt: existing.updatedAt || existing.createdAt,
      });
      claim.reviewer = null;
      claim.reviewedAt = null;
      claim.reviewNote = undefined;
    }
    claim.assessment = assessment;
    claim.privateDetail = input.privateDetail;
    claim.proofUrls = input.proofUrls;
    claim.proofKeys = input.proofKeys;
    claim.status = "pending";
    await claim.save(options);
    await Report.updateOne({_id:match.lostReport,university}, {status:"claimed"},options);
    const entries = [
      { user:claimant, title:"Claim submitted", message:"Track case", actionPath:"/claims/"+claim.id },
      { user:found.reporter, title:"A claim is under review", message:"View case", actionPath:"/cases/report/"+match.foundReport },
    ];
    // A MongoDB session cannot execute parallel operations in a transaction.
    for (const entry of entries) {
      const dedupeKey=["review",claim.id,claim.evidenceHistory.length,entry.user].join(":");
      await Notification.updateOne({user:entry.user,dedupeKey},
        {$setOnInsert:{...entry,dedupeKey,kind:"claim"}},{upsert:true,...options});
    }
    return {created:!existing,data:{id:claim.id,status:claim.status,createdAt:claim.createdAt}};
  });
  response.status(result.created ? 201 : 200).json({data:result.data});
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
