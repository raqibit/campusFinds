import type { mongo, Types } from "mongoose";
import { env } from "../config/env.js";
import { University } from "../models/university.js";
import { Report } from "../models/report.js";
import { User } from "../models/user.js";

// Browse, shared links and photo redirects must agree on what is publicly visible.
export function publicReportFilter(university: Types.ObjectId) {
  return {
    university,
    trashedAt: null,
    privateClaimFor: null,
    status: { $in: ["open", "matched", "claimed", "returned"] as const },
    ...(env.NODE_ENV === "production" && { isSample: { $ne: true } }),
  };
}

// Operator-only, read-only counts. Never move records between campuses automatically.
export async function inspectReportVisibility(db: mongo.Db, scope?: { university: Types.ObjectId; maxTimeMS: number }) {
  const campus = await db.collection(University.collection.name).findOne(
    { shortName: env.CAMPUS_SHORT_NAME, ...(scope && { _id: scope.university }) }, { projection: { active: 1 } },
  );
  if (!campus?.active) throw Object.assign(new Error("Inactive campus"), { code: "CAMPUS_UNAVAILABLE" });
  const reports = db.collection(Report.collection.name);
  const [totals] = await reports.aggregate([
    { $facet: {
      public: [{ $match: publicReportFilter(campus._id) }, { $count: "count" }],
      samples: [{ $match: { university: campus._id, isSample: true } }, { $count: "count" }],
      trash: [{ $match: { university: campus._id, trashedAt: { $ne: null } } }, { $count: "count" }],
      archivedOrRejected: [{ $match: { university: campus._id, trashedAt: null, status: { $in: ["archived", "rejected"] } } }, { $count: "count" }],
      outsideBinding: [{ $match: { university: { $ne: campus._id } } }, { $count: "count" }],
      missingReporter: [
        { $match: { university: campus._id, isSample: { $ne: true } } },
        { $lookup: { from: User.collection.name, localField: "reporter", foreignField: "_id",
          pipeline: [{ $match: { university: campus._id } }, { $project: { _id: 1 } }], as: "owner" } },
        { $match: { "owner.0": { $exists: false } } },
        { $count: "count" },
      ],
    } },
  ], { maxTimeMS: scope?.maxTimeMS ?? 15000 }).toArray();
  return Object.fromEntries(Object.entries(totals ?? {}).map(([label, rows]) => [label, rows[0]?.count ?? 0]));
}
