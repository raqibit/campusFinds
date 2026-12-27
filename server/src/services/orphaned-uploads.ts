import { Enquiry } from "../models/enquiry.js";
import { Claim } from "../models/claim.js";
import { Belonging } from "../models/belonging.js";
import { Report } from "../models/report.js";
import { CampusStatus } from "../models/campus-status.js";
import { deletePrivateObjects, listPrivateObjects } from "./object-storage.js";

const uploadPrefixes = ["report-media/", "claim-evidence/", "status-media/", "belonging-photo/", "belonging-proof/"];
const uploadGracePeriodMs = 48 * 60 * 60 * 1000;

export function cleanupWindow(workspaceCreatedAt: Date, now = new Date()) {
  if (!(workspaceCreatedAt instanceof Date) || !Number.isFinite(workspaceCreatedAt.getTime())) {
    throw new Error("WORKSPACE_AGE_UNKNOWN");
  }
  const cutoff = now.getTime() - uploadGracePeriodMs;
  // A rebuilt database cannot establish ownership of files from the previous workspace.
  return (uploaded?: Date) => Boolean(uploaded && uploaded > workspaceCreatedAt && uploaded.getTime() < cutoff);
}

export async function cleanupOrphanedUploads({ workspaceCreatedAt, apply = false }: { workspaceCreatedAt: Date; apply?: boolean }) {
  const eligible = cleanupWindow(workspaceCreatedAt);
  let unattachedCount = 0;

  for (const prefix of uploadPrefixes) {
    let continuationToken: string | undefined;
    do {
      const page = await listPrivateObjects(prefix, continuationToken);
      const candidates = (page.Contents || [])
        .filter((object) => object.Key && eligible(object.LastModified))
        .map((object) => object.Key!);
      if (candidates.length) {
        const candidateSet = new Set(candidates);
        const [reports, claims, statuses, belongings] = await Promise.all([
          Report.find({ imageKeys: { $in: candidates } }).select("+imageKeys").lean(),
          Claim.find({
            $or: [
              { proofKeys: { $in: candidates } },
              { "evidenceHistory.proofKeys": { $in: candidates } },
            ],
          }).select("+proofKeys +evidenceHistory").lean(),
          prefix === "status-media/" ? CampusStatus.find({ imageKey: { $in: candidates } }).select("+imageKey").lean() : [],
          prefix.startsWith("belonging-") ? Belonging.find({ $or: [{ photoKey: { $in: candidates } }, { proofKey: { $in: candidates } }] }).select("photoKey proofKey").lean() : [],
        ]);
        const referenced = new Set<string>();
        if (prefix === "claim-evidence/") {
          for (const key of await Enquiry.distinct("evidence.proof", { "evidence.proof": { $in: candidates } })) {
            if (typeof key === "string") referenced.add(key);
          }
        }
        for (const item of belongings) {
          if (item.photoKey) referenced.add(item.photoKey);
          if (item.proofKey) referenced.add(item.proofKey);
        }
        for (const status of statuses) if (status.imageKey) referenced.add(status.imageKey);
        for (const report of reports) for (const key of report.imageKeys || []) if (candidateSet.has(key)) referenced.add(key);
        for (const claim of claims) {
          for (const key of claim.proofKeys || []) if (candidateSet.has(key)) referenced.add(key);
          for (const version of claim.evidenceHistory || []) {
            for (const key of version.proofKeys || []) if (candidateSet.has(key)) referenced.add(key);
          }
        }
        const orphaned = candidates.filter((key) => !referenced.has(key));
        if (apply) await deletePrivateObjects(orphaned);
        unattachedCount += orphaned.length;
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
  }

  return unattachedCount;
}
