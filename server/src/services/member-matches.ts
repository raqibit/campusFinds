import { Types, type PipelineStage } from "mongoose";
import { AppError } from "../lib/errors.js";
import { Match, type MatchDocument } from "../models/match.js";
import { Report, type ReportDocument } from "../models/report.js";
import { publicLocation } from "../presenters/report.js";

type RelatedReport = Pick<ReportDocument,
  "title" | "category" | "publicDescription" | "attributes" | "location" | "happenedAt" |
  "timeWindow" | "imageUrls" | "photoKinds" | "reporter" | "status"
> & { _id: Types.ObjectId };

type Pair = Omit<MatchDocument, "lostReport" | "foundReport" | "descriptionAssessment" | "feedback"> & {
  _id: Types.ObjectId;
  lostReport: RelatedReport;
  foundReport: RelatedReport;
};

type Member = Pick<NonNullable<Express.Request["auth"]>, "userId" | "universityId" | "role">;

// Aggregation bypasses Mongoose select:false. Include only fields participants need
// and check both sides before counting, paging or authorising a change.
function joinReports(university: Types.ObjectId): PipelineStage[] {
  const stages: PipelineStage[] = [{ $project: {
    university: 1, lostReport: 1, foundReport: 1, scoringVersion: 1, reasons: 1, imageCompared: 1,
    candidateThreshold: 1, alertThreshold: 1, score: 1, factors: 1, status: 1, notifiedAt: 1, createdAt: 1, updatedAt: 1,
  } }];
  for (const field of ["lostReport", "foundReport"]) {
    stages.push({
      $lookup: {
        from: Report.collection.name, localField: field, foreignField: "_id", as: field,
        pipeline: [
          { $match: { university, status: { $ne: "rejected" }, trashedAt: null } },
          { $project: {
            title: 1, category: 1, publicDescription: 1, "attributes.colour": 1, "attributes.brand": 1, "attributes.model": 1,
            location: 1, happenedAt: 1, timeWindow: 1, imageUrls: 1, photoKinds: 1, reporter: 1, status: 1,
          } },
        ],
      },
    }, { $unwind: "$" + field });
  }
  return stages;
}

function present(pair: Pair) {
  const redact = (report: RelatedReport) => ({ ...report, location: publicLocation(report.location) });
  return { ...pair, lostReport: redact(pair.lostReport), foundReport: redact(pair.foundReport) };
}

export async function memberMatches(member: Member, page: number, limit: number) {
  const university = new Types.ObjectId(member.universityId);
  const ids = await Report.find({ reporter: member.userId, university, trashedAt: null }).distinct("_id");
  if (!ids.length) return { data: [], meta: { page, limit, total: 0 } };

  const [result] = await Match.aggregate<{ rows: Pair[]; count: { total: number }[] }>([
    { $match: {
      university, status: { $in: ["suggested", "reviewing", "approved"] },
      $or: [{ lostReport: { $in: ids } }, { foundReport: { $in: ids } }],
    } },
    ...joinReports(university),
    { $match: { $nor: [{ scoringVersion: "direct-claim", status: "suggested" }] } },
    { $facet: {
      rows: [{ $sort: { score: -1, createdAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
      count: [{ $count: "total" }],
    } },
  ]);
  return { data: result?.rows.map(present) ?? [], meta: { page, limit, total: result?.count[0]?.total ?? 0 } };
}

export async function memberMatch(member: Member, id: string, action: "view" | "dismiss") {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, "The supplied record identifier is invalid.", "INVALID_IDENTIFIER");
  const university = new Types.ObjectId(member.universityId);
  const [pair] = await Match.aggregate<Pair>([
    { $match: { _id: new Types.ObjectId(id), university } },
    ...joinReports(university),
  ]);
  if (!pair) throw new AppError(404, "Match unavailable.", "MATCH_NOT_FOUND");
  if (pair.scoringVersion === "direct-claim" && pair.status === "suggested" && String(pair.lostReport.reporter) !== member.userId) throw new AppError(404, "Match unavailable.", "MATCH_NOT_FOUND");
  const participant = [pair.lostReport, pair.foundReport].some(report => String(report.reporter) === member.userId);
  if (!participant && member.role !== "admin") throw new AppError(403, "You cannot " + action + " this match.", "FORBIDDEN");
  return present(pair);
}
