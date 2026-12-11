import { setTimeout as delay } from "node:timers/promises";
import { Report } from "../models/report.js";
import { Notification } from "../models/notification.js";
import { User } from "../models/user.js";
import { ReportWatch } from "../models/report-watch.js";
import { matchesReportWatch, prepareWatchedReport } from "./report-watch.js";

export async function deliverCampusNoticeBatch() {
  const report = await Report.findOne({ campusNoticePending: true }).sort({ _id: 1 })
    .select("type status isSample university title category publicDescription attributes location createdAt +campusNoticeCursor").lean();
  if (!report) return false;
  const checkpoint = { _id: report._id, campusNoticePending: true, campusNoticeCursor: report.campusNoticeCursor ?? null };
  const visible = !report.isSample && ["open", "matched", "claimed"].includes(report.status);
  const kind = report.type;
  const title = kind === "found" ? "Found on campus" : "Lost on campus";
  const dedupeKey = `${kind}:${report._id}`;
  const recipients = visible ? await User.find({ university: report.university, verified: true, suspendedAt: null,
    createdAt: { $lte: report.createdAt }, ...(report.campusNoticeCursor && { _id: { $gt: report.campusNoticeCursor } }) })
    .select("_id").sort({ _id: 1 }).limit(200).lean() : [];
  if (recipients.length) {
    const reportForWatches = prepareWatchedReport(report);
    const watches = await ReportWatch.find({ university: report.university, user: { $in: recipients.map(user => user._id) }, createdAt: { $lte: report.createdAt } })
      .select("user q category type landmark").lean();
    const watchedBy = new Set(watches.filter(watch => matchesReportWatch(reportForWatches, watch)).map(watch => String(watch.user)));
    await Notification.bulkWrite(recipients.map(user => ({ updateOne: {
      filter: { user: user._id, dedupeKey },
      update: { $setOnInsert: { user: user._id, dedupeKey, kind, title,
        message: [report.title, report.location?.label].filter(Boolean).join(" · "), actionPath: "/reports/" + report._id,
        ...(watchedBy.has(String(user._id)) && { watched: true, watchPriority: true }),
        createdAt: new Date(), pushAvailableAt: new Date(), pushAttempts: 0, readAt: null } }, upsert: true, timestamps: false,
    } })), { ordered: false });
  }
  await Report.updateOne(checkpoint, recipients.length === 200
    ? { $set: { campusNoticeCursor: recipients[recipients.length - 1]!._id } }
    : { $unset: { campusNoticePending: 1, campusNoticeCursor: 1 } }, { timestamps: false });
  return true;
}

export function startCampusNotices() {
  let stopped = false;
  const finished = (async () => {
    while (!stopped) {
      try { if (await deliverCampusNoticeBatch()) continue; }
      catch { console.warn("Campus notice delivery will retry."); }
      await delay(1500);
    }
  })();
  return async () => { stopped = true; await finished; };
}
