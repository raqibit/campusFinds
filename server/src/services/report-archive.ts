import { Report } from "../models/report.js";

const archiveAfterDays = 30;

export function staleEventFilter(now = new Date()) {
  const cutoff = new Date(now.getTime() - archiveAfterDays * 86_400_000);
  return { $or: [{ happenedAt: { $lte: cutoff } }, { happenedAt: null, createdAt: { $lte: cutoff } }] };
}

export function archiveFilter(now = new Date()) {
  return { handoverClaim: null, pickupDesk: null, moderationState: { $ne: "flagged" as const }, status: { $in: ["open", "matched"] as const }, ...staleEventFilter(now) };
}

export async function archiveExpiredReports(now = new Date()) {
  const result = await Report.updateMany(archiveFilter(now), { $set: { status: "archived" } });
  return result.modifiedCount;
}

export { archiveAfterDays };
