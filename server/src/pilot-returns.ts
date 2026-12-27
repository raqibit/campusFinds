import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { mongo } from "mongoose";
import { isAtlasDatabase } from "./config/service-locations.js";
import { z } from "zod";

export function pilotWindow(from: string | undefined, through: string | undefined) {
  const date = z.iso.date();
  if (!date.safeParse(from).success || !date.safeParse(through).success || !from || !through || from > through) {
    throw new Error("Supply --from and --through as ordered YYYY-MM-DD dates.");
  }
  return { start: new Date(from), end: new Date(Date.parse(through) + 86_400_000) };
}

// This command uses the native read API so connecting never creates collections or indexes.
export async function summarizeReturns(db: mongo.Db, shortName: string, start: Date, end: Date) {
  const campus = await db.collection("universities").findOne({ shortName, active: true }, { projection: { _id: 1 } });
  if (!campus) throw new Error("The selected database has no active workspace for this campus.");
  const { lostReportsPublished, handoversCompleted, timedHandovers, medianReportToReturnMinutes } = await campusReturnStats(db, campus._id, start, end);
  return { campus: shortName, fromInclusive: start.toISOString(), untilExclusive: end.toISOString(), lostReportsPublished, handoversCompleted, timedHandovers, medianReportToReturnMinutes };
}

export async function campusReturnStats(db: mongo.Db, university: mongo.ObjectId, start: Date, end: Date) {
  const window = { $gte: start, $lt: end };
  const [reportsByDay, rows] = await Promise.all([
    db.collection("reports").aggregate<{ _id: string; count: number }>([
      { $match: { university, type: "lost", isSample: { $ne: true }, createdAt: window } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    ]).toArray(),
    db.collection("handovers").aggregate<{ completedAt: Date; elapsedMs: number | null }>([
      { $match: { completedAt: window } },
      { $project: { claim: 1, completedAt: 1 } },
      { $lookup: { from: "claims", localField: "claim", foreignField: "_id", pipeline: [{ $project: { match: 1 } }], as: "claim" } },
      { $unwind: "$claim" },
      { $lookup: { from: "matches", localField: "claim.match", foreignField: "_id", pipeline: [
        { $match: { university } }, { $project: { lostReport: 1 } },
      ], as: "pair" } },
      { $unwind: "$pair" },
      // Direct cases have no synthetic match or legacy handover. A found-only
      // return contributes to completions but has no lost-report start time.
      { $unionWith: { coll: "enquiries", pipeline: [
        { $match: { university, outcome: "returned", completedAt: window } },
        { $project: { completedAt: 1, pair: { lostReport: { $cond: [{ $eq: ["$type","lost"] }, "$report", "$linked"] } } } },
      ] } },
      { $lookup: { from: "reports", localField: "pair.lostReport", foreignField: "_id", pipeline: [
        { $match: { university, type: "lost" } }, { $project: { createdAt: 1 } },
      ], as: "lost" } },
      { $unwind: { path: "$lost", preserveNullAndEmptyArrays: true } },
      { $project: { _id: 0, completedAt: 1, elapsedMs: { $cond: [
        { $and: [{ $eq: [{ $type: "$lost.createdAt" }, "date"] }, { $lte: ["$lost.createdAt", "$completedAt"] }] },
        { $subtract: ["$completedAt", "$lost.createdAt"] }, null,
      ] } } },
    ]).toArray(),
  ]);
  const completedDays = new Map<string, number>();
  for (const row of rows) { const day = row.completedAt.toISOString().slice(0, 10); completedDays.set(day, (completedDays.get(day) ?? 0) + 1); }
  const durations = rows.flatMap(row => row.elapsedMs === null ? [] : [row.elapsedMs]).sort((a, b) => a - b);
  const low = durations[Math.floor((durations.length - 1) / 2)];
  const high = durations[Math.floor(durations.length / 2)];
  return {
    daily: Array.from({ length: Math.ceil((end.getTime() - start.getTime()) / 86400000) }, (_, index) => {
      const date = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10);
      return { date, lost: reportsByDay.find(row => row._id === date)?.count ?? 0, returned: completedDays.get(date) ?? 0 };
    }),
    lostReportsPublished: reportsByDay.reduce((sum, row) => sum + row.count, 0), handoversCompleted: rows.length, timedHandovers: durations.length,
    medianReportToReturnMinutes: low === undefined || high === undefined ? null : (low + high) / 120_000,
  };
}

async function main() {
  const { values } = parseArgs({ options: { from: { type: "string" }, through: { type: "string" }, campus: { type: "string" } } });
  const { start, end } = pilotWindow(values.from, values.through);
  const campus = (values.campus || process.env.CAMPUS_SHORT_NAME || "UI").trim().toUpperCase();
  const uri = process.env.MONGODB_URI;
  if (!uri || !isAtlasDatabase(uri)) throw new Error("Set MONGODB_URI to the Atlas database for this report.");
  const client = new mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    console.log(JSON.stringify(await summarizeReturns(client.db(), campus, start, end), null, 2));
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    // Driver errors may include deployment details. Keep them out of the exported summary.
    console.error(error instanceof mongo.MongoError || error.name === "MongoParseError" ? "Could not read the selected MongoDB database." : error.message);
    process.exitCode = 1;
  });
}
