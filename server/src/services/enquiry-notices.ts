import { Enquiry, type Recovery } from "../models/enquiry.js";
import { Notification } from "../models/notification.js";
import { Types } from "mongoose";

export function queueNotice(item: Recovery, recipient: string, title: string, message: string, kind = "claim") {
  const dedupeKey = ["direct", item.id, item.history.length, kind, recipient].join(":");
  item.outbox.push({ user: new Types.ObjectId(recipient), kind, title, message, dedupeKey });
}

// Reconciliation is safe after a crash between the upsert and acknowledgement.
// Never remove a later event when another process is draining an older batch.
export async function flushNotices(filter: { _id: Types.ObjectId } | { "outbox.user": string }) {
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
