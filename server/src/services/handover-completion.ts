import { setTimeout as delay } from "node:timers/promises";
import type { Types } from "mongoose";
import { env } from "../config/env.js";
import { AuditEvent } from "../models/audit-event.js";
import { ChatMessage } from "../models/chat-message.js";
import { Claim } from "../models/claim.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Notification } from "../models/notification.js";
import { Report } from "../models/report.js";

export async function completeHandover(input: {
  id: string;
  university: string | Types.ObjectId;
  match: { _id: Types.ObjectId; lostReport: Types.ObjectId; foundReport: Types.ObjectId };
  completedAt: Date;
  recipients: Types.ObjectId[];
  pickup?: boolean;
}) {
  if (env.CHAT_RETENTION_DAYS) {
    const expiresAt = new Date(input.completedAt.getTime() + env.CHAT_RETENTION_DAYS * 86400000);
    await ChatMessage.updateMany({ match: input.match._id, expiresAt: null }, { expiresAt });
  }
  await Report.updateMany({ _id: { $in: [input.match.lostReport, input.match.foundReport] }, university: input.university, status: { $ne: "returned" } }, { status: "returned" });
  const recipients = new Set(input.recipients.map(String));
  await Promise.all([...recipients].map(async user => {
    const dedupeKey = `handover-complete:${input.id}:${user}`;
    try {
      await Notification.updateOne({ user, dedupeKey }, { $setOnInsert: {
        user, dedupeKey, kind: "handover", title: "Item return confirmed",
        message: input.pickup ? "Campus staff confirmed collection. This case is now closed." : "Both parties confirmed the handover. This case is now closed.",
        actionPath: `/handovers/${input.id}`,
      } }, { upsert: true });
    } catch (issue) {
      if (!(issue && typeof issue === "object" && "code" in issue && issue.code === 11000)) throw issue;
    }
  }));
}

export async function finalizeDeskPickup(id: Types.ObjectId) {
  const handover = await Handover.findOne({ _id: id, pickupFinalizationPending: true })
    .select("claim completedAt +pickupCollectedBy").lean();
  if (!handover?.completedAt || !handover.pickupCollectedBy) return;
  const claim = await Claim.findById(handover.claim).select("claimant match").lean();
  const match = claim && await Match.findById(claim.match).select("university lostReport foundReport").lean();
  if (!claim || !match) throw new Error("A collected desk pickup is missing its recovery case.");
  const found = await Report.findOne({ _id: match.foundReport, university: match.university }).select("reporter").lean();
  await completeHandover({ id: String(id), university: match.university, match, completedAt: handover.completedAt,
    recipients: [claim.claimant, ...(found ? [found.reporter] : [])], pickup: true });
  const dedupeKey = `pickup.collected:${id}`;
  await AuditEvent.updateOne({ dedupeKey }, { $setOnInsert: {
    university: match.university, actor: handover.pickupCollectedBy, dedupeKey,
    action: "pickup.collected", targetType: "handover", targetId: String(id),
    metadata: { completedAt: handover.completedAt },
  } }, { upsert: true });
  await Handover.updateOne({ _id: id, pickupFinalizationPending: true }, { $unset: { pickupFinalizationPending: 1 } });
}

export function startPickupFinalization() {
  let stopped = false;
  const finished = (async () => {
    while (!stopped) {
      try {
        const pending = await Handover.find({ pickupFinalizationPending: true }).sort({ _id: 1 }).limit(20).select("_id").lean();
        const results = await Promise.allSettled(pending.map(handover => finalizeDeskPickup(handover._id)));
        if (results.some(result => result.status === "rejected")) console.warn("Desk pickup finalization will retry.");
      } catch {
        console.warn("Desk pickup finalization will retry.");
      }
      if (!stopped) await delay(5000);
    }
  })();
  return async () => { stopped = true; await finished; };
}
