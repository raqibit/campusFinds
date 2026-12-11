import { Types } from "mongoose";
import { matchFeedbackReasons, type MatchFeedbackReason } from "../config/match-feedback.js";
import { Claim } from "../models/claim.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";

export async function readMatchQuality(university: Types.ObjectId, since: Date) {
  const reportLookup = (localField: string, as: string) => ({
    $lookup: { from: Report.collection.name, localField, foreignField: "_id", as,
      pipeline: [
        { $match: { university, isSample: { $ne: true } } },
        { $project: { consented: { $eq: [{ $type: "$matchingConsentAt" }, "date"] } } },
      ],
    },
  });
  const rows = await Match.aggregate<{
    _id: { outcome: "returned" | "dismissed"; reason?: MatchFeedbackReason | null; version: string };
    count: number; photoPairs: number; photoScore: number;
  }>([
    { $match: { university, $or: [
      { status: "approved" },
      { status: "rejected", "feedback.reason": { $in: matchFeedbackReasons }, "feedback.recordedAt": { $gte: since } },
    ] } },
    { $lookup: { from: Claim.collection.name, localField: "_id", foreignField: "match", as: "return",
      pipeline: [
        { $match: { status: "approved" } },
        { $lookup: { from: Handover.collection.name, localField: "_id", foreignField: "claim", as: "handover",
          pipeline: [{ $match: { completedAt: { $gte: since } } }, { $project: { _id: 1 } }],
        } },
        { $match: { "handover.0": { $exists: true } } },
        { $project: { _id: 1 } }, { $limit: 1 },
      ],
    } },
    { $match: { $or: [{ status: "rejected" }, { "return.0": { $exists: true } }] } },
    reportLookup("lostReport", "lost"), { $unwind: "$lost" },
    reportLookup("foundReport", "found"), { $unwind: "$found" },
    { $set: { hasPhotoPair: { $and: [{ $eq: ["$imageCompared", true] }, "$lost.consented", "$found.consented"] } } },
    { $group: {
      _id: { outcome: { $cond: [{ $eq: ["$status", "approved"] }, "returned", "dismissed"] },
        reason: "$feedback.reason", version: { $ifNull: ["$scoringVersion", "baseline-v1"] } },
      count: { $sum: 1 },
      photoPairs: { $sum: { $cond: ["$hasPhotoPair", 1, 0] } },
      photoScore: { $sum: { $cond: ["$hasPhotoPair", "$score", 0] } },
    } },
  ]);

  const reasons = new Map<MatchFeedbackReason, number>();
  const versions = new Map<string, { version: string; outcome: "returned" | "dismissed"; pairs: number; sum: number }>();
  let confirmedReturns = 0;
  let dismissals = 0;
  for (const { _id: { outcome, reason, version }, count, photoPairs, photoScore } of rows) {
    if (outcome === "returned") confirmedReturns += count;
    else {
      dismissals += count;
      if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + count);
    }
    if (!photoPairs) continue;
    const key = `${version}:${outcome}`;
    const entry = versions.get(key) ?? { version, outcome, pairs: 0, sum: 0 };
    entry.pairs += photoPairs;
    entry.sum += photoScore;
    versions.set(key, entry);
  }
  return {
    confirmedReturns,
    dismissals,
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    photoComparisons: [...versions.values()].map(({ sum, ...row }) => ({ ...row, meanScore: Math.round(sum / row.pairs) })),
  };
}
