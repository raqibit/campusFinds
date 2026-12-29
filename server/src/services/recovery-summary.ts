import { interactiveQueryMs } from "../config/database-policy.js";
import { Types } from "mongoose";
import { Claim } from "../models/claim.js";
import { Match } from "../models/match.js";

export type RecoverySummary = { claimants: number; phase: "negotiating" | "awaiting_delivery" | "returned" | "none" };

export async function recoverySummaries(items: { _id: Types.ObjectId; university: Types.ObjectId; status: string }[]) {
  const result = new Map<string, RecoverySummary>();
  if (!items.length) return result;
  const ids = items.map(item => item._id);
  const rows = await Match.aggregate<{ _id: Types.ObjectId; claimants: number; approved: boolean }>([
    { $match: { university: items[0]!.university, status: { $in: ["reviewing", "approved"] },
      $or: [{ foundReport: { $in: ids } }, { lostReport: { $in: ids } }] } },
    { $lookup: { from: Claim.collection.name, localField: "_id", foreignField: "match", as: "claims",
      pipeline: [{ $match: { status: { $in: ["pending", "more_evidence", "approved"] } } }, { $project: { claimant: 1, status: 1 } }] } },
    { $unwind: "$claims" },
    { $project: { reports: ["$foundReport", "$lostReport"], claimant: "$claims.claimant", approved: { $eq: ["$claims.status", "approved"] } } },
    { $unwind: "$reports" }, { $match: { reports: { $in: ids } } },
    { $group: { _id: { report: "$reports", claimant: "$claimant" }, approved: { $max: "$approved" } } },
    { $group: { _id: "$_id.report", claimants: { $sum: 1 }, approved: { $max: "$approved" } } },
  ]).option({ maxTimeMS: interactiveQueryMs });
  const byReport = new Map(rows.map(row => [String(row._id), row]));
  for (const item of items) {
    const entry = byReport.get(String(item._id));
    result.set(String(item._id), { claimants: entry?.claimants ?? 0, phase: item.status === "returned" ? "returned" :
      entry?.approved ? "awaiting_delivery" : entry?.claimants ? "negotiating" : "none" });
  }
  return result;
}
