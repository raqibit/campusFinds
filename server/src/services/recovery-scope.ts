import mongoose, { type ClientSession, type Types } from "mongoose";
import { env } from "../config/env.js";
import { Claim } from "../models/claim.js";
import { Enquiry } from "../models/enquiry.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";

type University = Types.ObjectId | string;
type Reports = Types.ObjectId[];

// Only standalone test fixtures lack sessions. Always exercise transactions
// on a replica set, including isolated replica-based integration runs.
export async function recoveryTransaction<T>(work: (session: ClientSession | null) => Promise<T>) {
  if (env.NODE_ENV === "test") {
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== "isdbgrid") return work(null);
  }
  return mongoose.connection.transaction(work);
}

// Apply exclusions before pagination, so the queue and its count agree.
export async function reviewExclusions(university: string, user: string) {
  const [direct, claimPairs] = await Promise.all([
    Enquiry.find({ university, $or: [{ poster: user }, { respondent: user }] })
      .select("report linked")
      .lean(),
    Claim.distinct("match", { claimant: user }),
  ]);
  const legacy = claimPairs.length
    ? await Match.find({ university, _id: { $in: claimPairs } })
        .select("lostReport foundReport")
        .lean()
    : [];
  return [
    ...direct.flatMap((c) => (c.linked ? [c.report, c.linked] : [c.report])),
    ...legacy.flatMap((pair) => [pair.lostReport, pair.foundReport]),
  ];
}

export function activeDirectClaim(
  university: University,
  reports: Reports,
  parties?: { claimant: Types.ObjectId; finder: Types.ObjectId },
) {
  return Enquiry.exists({
    ...parties,
    university,
    outcome: "open",
    claim: { $in: ["pending", "approved", "disputed", "more"] },
    $or: [{ report: { $in: reports } }, { linked: { $in: reports } }],
  });
}

function relatedMatches(university: University, reports: Reports, session: ClientSession | null) {
  return Match.find({
    university,
    $or: [{ lostReport: { $in: reports } }, { foundReport: { $in: reports } }],
  })
    .distinct("_id")
    .session(session);
}

export async function activeMatchedClaim(
  university: University,
  reports: Reports,
  session: ClientSession | null = null,
  parties?: { claimant: Types.ObjectId; finder: Types.ObjectId },
) {
  let matches = await relatedMatches(university, reports, session);
  if (parties && matches.length) {
    const candidates = await Match.find({ university, _id: { $in: matches } })
      .select("foundReport")
      .session(session)
      .lean();
    const found = await Report.find({
      university,
      reporter: parties.finder,
      type: "found",
      _id: { $in: candidates.map((c) => c.foundReport) },
    })
      .distinct("_id")
      .session(session);
    const owned = new Set(found.map(String));
    matches = candidates.filter((c) => owned.has(String(c.foundReport))).map((c) => c._id);
  }
  return (
    matches.length > 0 &&
    Claim.exists({
      ...(parties && { claimant: parties.claimant }),
      match: { $in: matches },
      status: { $in: ["pending", "more_evidence", "approved"] },
    }).session(session)
  );
}

// An investigator must be independent of every enquiry about the same item,
// including claims that began through the older match-based workflow.
export async function involvedInRecovery(
  university: University,
  reports: Reports,
  user: string,
  session: ClientSession | null = null,
) {
  const thread = await Enquiry.exists({
    university,
    $and: [
      { $or: [{ report: { $in: reports } }, { linked: { $in: reports } }] },
      { $or: [{ poster: user }, { respondent: user }] },
    ],
  }).session(session);
  if (thread) return true;
  const matches = await relatedMatches(university, reports, session);
  return (
    matches.length > 0 && Boolean(await Claim.exists({ match: { $in: matches }, claimant: user }).session(session))
  );
}
