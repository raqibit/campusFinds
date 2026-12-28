import type { mongo } from "mongoose";

export async function recoveryCohort(db: mongo.Db, university: mongo.ObjectId, start: Date, end: Date) {
  const followUpDays = 14;
  const followUp = followUpDays * 86_400_000;
  const cohortStart = new Date(start.getTime() - followUp);
  const cohortEnd = new Date(end.getTime() - followUp);
  const reports = {
    university, type: "lost", privateClaimFor: null, isSample: { $ne: true }, status: { $ne: "rejected" },
    createdAt: { $gte: cohortStart, $lt: cohortEnd },
  };
  const [eligible, counts] = await Promise.all([
    db.collection("reports").countDocuments(reports),
    db.collection("handovers").aggregate<{ total: number }>([
      { $match: {
        completedAt: { $gte: cohortStart, $lt: end },
        $or: [{ finderConfirmedAt: { $type: "date" }, ownerConfirmedAt: { $type: "date" } }, { pickupCollectedBy: { $type: "objectId" } }],
      } },
      { $project: { claim: 1, completedAt: 1 } },
      { $lookup: { from: "claims", localField: "claim", foreignField: "_id", pipeline: [{ $project: { match: 1 } }], as: "claim" } },
      { $unwind: "$claim" },
      { $lookup: { from: "matches", localField: "claim.match", foreignField: "_id", pipeline: [
        { $match: { university } }, { $project: { lostReport: 1 } },
      ], as: "pair" } },
      { $unwind: "$pair" },
      { $lookup: { from: "reports", localField: "pair.lostReport", foreignField: "_id", pipeline: [
        { $match: reports }, { $project: { createdAt: 1 } },
      ], as: "lost" } },
      { $unwind: "$lost" },
      { $match: { $expr: { $and: [
        { $gte: ["$completedAt", "$lost.createdAt"] },
        { $lte: ["$completedAt", { $add: ["$lost.createdAt", followUp] }] },
      ] } } },
      { $group: { _id: "$lost._id" } },
      { $count: "total" },
    ]).toArray(),
  ]);
  const recovered = counts[0]?.total ?? 0;
  return { eligible, recovered, followUpDays, from: cohortStart.toISOString(), until: cohortEnd.toISOString() };
}
