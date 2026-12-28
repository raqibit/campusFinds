import { Enquiry, type Recovery } from "../models/enquiry.js";
import { Notification } from "../models/notification.js";
import { Types } from "mongoose";
import { env } from "../config/env.js";

export function queueNotice(item: Recovery, recipient: string, title: string, message: string, kind = "claim") {
  const dedupeKey = ["direct", item.id, item.history.length, kind, recipient].join(":");
  item.outbox.push({ user: new Types.ObjectId(recipient), kind, title, message, dedupeKey });
}

// Consume the pending reminder and append both notices in one conditional
// write. A changed appointment, dispute or acknowledgement cancels this job.
export async function deliverCollectionReminders(now = new Date()) {
  const due = await Enquiry.find({ reminderAt: { $lte: now } })
    .sort({ reminderAt: 1 })
    .select("claim outcome scheduled reminderAt poster respondent released received")
    .limit(10)
    .lean();
  for (const row of due) {
    const current =
      row.outcome === "open" &&
      row.claim === "approved" &&
      row.scheduled &&
      row.scheduled > now &&
      !row.released &&
      !row.received;
    const entries = current
      ? [row.poster, row.respondent].map((user) => ({
          user,
          title: "Collection coming up",
          message: "View collection",
          kind: "handover",
          dedupeKey: ["appointment", row._id, row.scheduled!.getTime(), user].join(":"),
        }))
      : [];
    const consumed = await Enquiry.updateOne(
      {
        _id: row._id,
        reminderAt: row.reminderAt,
        scheduled: row.scheduled,
        claim: row.claim,
        outcome: row.outcome,
      },
      { $unset: { reminderAt: 1 }, ...(entries.length && { $push: { outbox: { $each: entries } } }) },
      { timestamps: false },
    );
    if (consumed.modifiedCount && entries.length) await flushNotices({ _id: row._id });
  }
}

// No keep-alive traffic. Reconcile an interrupted outbox on process wake-up
// and once a minute while the existing API is running.
export function startCaseNotices() {
  if (env.NODE_ENV === "production" && !env.FEATURE_DIRECT_RECOVERY) return async () => {};
  let pending: Promise<void> | undefined;
  const tick = () => {
    if (pending) return;
    pending = (async () => {
      await deliverCollectionReminders();
      await flushNotices({ "outbox.user": { $exists: true } });
    })()
      .catch(() => console.error(JSON.stringify({ event: "case_notice_retry" })))
      .finally(() => {
        pending = undefined;
      });
  };
  tick();
  const interval = setInterval(tick, 60000);
  interval.unref();
  return async () => {
    clearInterval(interval);
    await pending;
  };
}

// Reconciliation is safe after a crash between the upsert and acknowledgement.
// Never remove a later event when another process is draining an older batch.
export async function flushNotices(
  filter: { _id: Types.ObjectId } | { "outbox.user": string | { $exists: true } },
) {
  const batch = await Enquiry.find({ ...filter, "outbox.0": { $exists: true } })
    .select("outbox")
    .limit(30)
    .lean();
  for (const item of batch) {
    for (const { user, title, message, dedupeKey, kind } of item.outbox) {
      await Notification.updateOne(
        { user, dedupeKey },
        {
          $setOnInsert: {
            user,
            dedupeKey,
            title,
            message,
            kind,
            actionPath: "/cases/direct/" + item._id,
          },
        },
        { upsert: true },
      );
    }
    await Enquiry.updateOne(
      { _id: item._id },
      { $pull: { outbox: { _id: { $in: item.outbox.map((row) => row._id) } } } },
      { timestamps: false },
    );
  }
}
