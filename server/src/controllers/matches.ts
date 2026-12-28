import { memberMatch, memberMatches } from "../services/member-matches.js";
import { z } from "zod";
import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { Claim } from "../models/claim.js";
import { scoreReports } from "../services/matching.js";
import { matchFeedbackReasons } from "../config/match-feedback.js";

export const compareReports = asyncRoute(async (request, response) => {
  const id = z.string().regex(/^[a-f\d]{24}$/i);
  const { lostId, foundId } = z.object({ lostId: id, foundId: id }).parse(request.body);
  const { universityId: university, userId } = request.auth!;
  const available = { university, privateClaimFor: null, trashedAt: null, isSample: { $ne: true }, status: { $in: ["open", "matched", "claimed"] as const }, handoverClaim: null };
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
});

// A direct claim uses a private case record, not a public lost report. Deterministic
// identifiers make repeated requests safe without creating duplicate cases.
export const startDirectClaim = asyncRoute(async (request, response) => {
  const { foundId } = z.object({ foundId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(request.body);
  const { universityId: university, userId } = request.auth!;
  const found = await Report.findOne({ _id: foundId, university, reporter: { $ne: userId }, type: "found",
    privateClaimFor: null, isSample: { $ne: true }, trashedAt: null,
    status: { $in: ["open", "matched", "claimed"] }, handoverClaim: null }).lean();
  if (!found) throw new AppError(404, "This item is not accepting claims.", "CLAIM_REPORT_UNAVAILABLE");
  const existing = await Claim.find({ claimant: userId, status: { $in: ["pending", "more_evidence", "approved"] } }).distinct("match");
  const linked = await Match.findOne({ _id: { $in: existing }, university, foundReport: found._id, status: { $in: ["reviewing", "approved"] } }).select("_id").lean();
  if (linked) { response.json({ data: { id: linked._id } }); return; }
  const lostId = new Types.ObjectId(createHash("sha256").update(["campusfind/direct-claim/v1", university, userId, String(found._id)].join(":")).digest().subarray(0, 12));
  const own = await Report.findOne({ _id: lostId, university, reporter: userId, privateClaimFor: found._id }).lean();
  if (!own) {
    try {
      await Report.create({ _id: lostId, university, reporter: userId, privateClaimFor: found._id, type: "lost",
        title: "Claim for " + found.title, category: found.category, publicDescription: "Private ownership inquiry.",
        location: { label: "Location unknown", unknown: true }, happenedAt: null, status: "open" });
    } catch (issue) {
      if (!(issue instanceof Error && "code" in issue && issue.code === 11000 && await Report.exists({ _id: lostId, university, reporter: userId, privateClaimFor: found._id }))) throw issue;
    }
  }
  const pair = { university, lostReport: lostId, foundReport: found._id };
  const match = await Match.findOneAndUpdate(pair, { $setOnInsert: { ...pair,
    score: 0, factors: { image: 0, text: 0, attributes: 0, location: 0, date: 0 },
    scoringVersion: "direct-claim", reasons: ["Ownership claim initiated by a campus member."], imageCompared: false,
    status: "suggested" } }, { upsert: true, returnDocument: "after" }).lean();
  if (!match || match.status === "rejected") throw new AppError(409, "This claim case has closed.", "MATCH_CLOSED");
  response.json({ data: { id: match._id } });
});

export const listMyMatches = asyncRoute(async (request, response) => {
  const query = z.object({
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  }).parse(request.query);
  response.json(await memberMatches(request.auth!, query.page, query.limit));
});

export const getMatch = asyncRoute(async (request, response) => {
  const data = await memberMatch(request.auth!, String(request.params.matchId), "view");
  response.json({ data });
});

export const dismissMatch = asyncRoute(async (request, response) => {
  const { reason } = z.object({ reason: z.enum(matchFeedbackReasons).optional() }).strict().parse(request.body ?? {});
  const universityId = request.auth!.universityId;
  const match = await memberMatch(request.auth!, String(request.params.matchId), "dismiss");
  const { lostReport: lost, foundReport: found } = match;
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
});
