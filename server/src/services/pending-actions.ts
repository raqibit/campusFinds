import { Types } from "mongoose";
import { Claim } from "../models/claim.js";
import { Enquiry } from "../models/enquiry.js";
import { Notification } from "../models/notification.js";

// The bell is a projection of the work still outstanding. Reading a notice
// never grants access, changes custody or completes an action.
export async function pendingActions(user: string, university: string) {
  const [cases, legacy] = await Promise.all([
    Enquiry.find({
      university,
      outcome: "open",
      $or: [
        { poster: user, contact: "pending", claim: { $ne: "disputed" } },
        { claimant: user, claim: "more" },
        { finder: user, claim: "pending", custody: "unknown" },
        { claimant: user, claim: "approved", received: null },
        { finder: user, claim: "approved", custody: "held", released: null },
        { reviewer: user, claim: { $in: ["pending", "disputed"] } },
      ],
    })
      .select("claim contact poster claimant finder reviewer")
      .lean(),
    Claim.find({ claimant: user, status: "more_evidence" }).select("_id").lean(),
  ]);
  const requests: string[] = [];
  const review: string[] = [];
  const collection: string[] = [];
  for (const item of cases) {
    const path = "/cases/direct/" + item._id;
    if (item.poster.equals(user) && item.contact === "pending") requests.push(path);
    else if (item.claim === "approved") collection.push(path);
    else review.push(path);
  }
  if (!cases.length && !legacy.length) return [];
  const rows = await Notification.aggregate<{ notice: Types.ObjectId }>([
    {
      $match: {
        user: new Types.ObjectId(user),
        $or: [
          { actionPath: { $in: requests }, message: "Review request" },
          { actionPath: { $in: review }, kind: "claim" },
          { actionPath: { $in: collection }, kind: "handover" },
          { actionPath: { $in: legacy.map((c) => "/claims/" + c._id) }, kind: "claim" },
        ],
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    { $group: { _id: "$actionPath", notice: { $first: "$_id" } } },
  ]);
  return rows.map((r) => r.notice);
}
