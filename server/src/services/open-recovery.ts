import { Claim } from "../models/claim.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";

// Protect both sides of an active case from an account action interrupting collection.
export async function hasOpenRecovery(id: string, university: string) {
  const reports = await Report.find({ reporter: id, university }).distinct("_id");
  const matches = await Match.find({ university, $or: [{ lostReport: { $in: reports } }, { foundReport: { $in: reports } }] }).distinct("_id");
  const scope = { $or: [{ claimant: id }, { match: { $in: matches } }] };
  const [pending, approved] = await Promise.all([
    Claim.exists({ ...scope, status: { $in: ["pending", "more_evidence"] } }),
    Claim.find({ ...scope, status: "approved" }).distinct("_id"),
  ]);
  return Boolean(pending || await Handover.exists({ claim: { $in: approved }, completedAt: null }));
}
