import { env } from "../config/env.js";
import { AuditEvent } from "../models/audit-event.js";
import { Belonging } from "../models/belonging.js";
import { StaffGrant } from "../models/staff-grant.js";
import { CampusFollow } from "../models/campus-follow.js";
import { CampusStatus, CampusStatusReaction } from "../models/campus-status.js";
import { ChatMessage } from "../models/chat-message.js";
import { ChatMember, ChatTyping } from "../models/chat-member.js";
import { Claim } from "../models/claim.js";
import { EmailVerification } from "../models/email-verification.js";
import { ForumFlag } from "../models/forum-flag.js";
import { ForumReply } from "../models/forum-reply.js";
import { ForumThread } from "../models/forum-thread.js";
import { ForumTopic } from "../models/forum-topic.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { MatchingJob } from "../models/matching-job.js";
import { Notification } from "../models/notification.js";
import { PushDevice } from "../models/push-device.js";
import { OAuthAttempt } from "../models/oauth-attempt.js";
import { Report } from "../models/report.js";
import { RoomMessage } from "../models/room-message.js";
import { ReportWatch } from "../models/report-watch.js";
import { StudyGroup } from "../models/study-group.js";
import { StudySession } from "../models/study-session.js";
import { University } from "../models/university.js";
import { UserSession } from "../models/user-session.js";
import { User } from "../models/user.js";

export const baselineModels = [
  User, UserSession, University, EmailVerification, OAuthAttempt, Report, ReportWatch,
  Match, Claim, Handover, Notification, PushDevice, ChatMessage, ChatMember, ChatTyping, RoomMessage,
  ForumTopic, ForumThread, ForumReply, ForumFlag, CampusFollow, CampusStatus, CampusStatusReaction,
  StudyGroup, StudySession, AuditEvent, MatchingJob,
];

export const workspaceModels = [...baselineModels, Belonging, StaffGrant];

export async function applyRecoveryBaseline(assertLease: () => void) {
  // Never replace a missing campus with an unrelated ObjectId while its records survive.
  if (!await University.exists({ shortName: env.CAMPUS_SHORT_NAME })) {
    for (const model of workspaceModels) {
      if (!model.schema.path("university")) continue;
      assertLease();
      const linked = await model.collection.findOne({ university: { $ne: null } }, { projection: { _id: 1 } });
      if (linked) throw new Error("CAMPUS_RECONCILIATION_REQUIRED");
    }
    assertLease();
    await University.updateOne({ shortName: env.CAMPUS_SHORT_NAME }, {
      $setOnInsert: {
        name: env.CAMPUS_NAME, shortName: env.CAMPUS_SHORT_NAME,
        emailDomain: env.CAMPUS_EMAIL_DOMAIN, campuses: ["Main Campus"], active: true,
      },
    }, { upsert: true });
  }
  // Backfill ownership constraints for handovers that predate the found-report index.
  for await (const handover of Handover.find({
    $or: [{ foundReport: null }, { completedAt: null }],
  }).select("claim foundReport completedAt").lean().cursor()) {
    assertLease();
    const claim = await Claim.findById(handover.claim).select("match").lean();
    const match = claim && await Match.findById(claim.match).select("foundReport lostReport").lean();
    if (!match) continue;
    assertLease();
    if (!handover.foundReport) await Handover.updateOne({ _id: handover._id, foundReport: null }, { foundReport: match.foundReport });
    if (!handover.completedAt) {
      const reserved = await Report.updateMany({
        _id: { $in: [match.lostReport, match.foundReport] },
        $or: [{ handoverClaim: null }, { handoverClaim: handover.claim }],
      }, { $set: { handoverClaim: handover.claim } });
      if (reserved.matchedCount !== 2) throw new Error("HANDOVER_RECONCILIATION_REQUIRED");
    }
  }
  const original = await University.findOne({ shortName: "UI" }).select("_id").lean();
  if (original) {
    assertLease();
    await ForumThread.updateMany({ university: null }, { university: original._id });
    assertLease();
    await ForumFlag.updateMany({ university: null }, { university: original._id });
  }
  for (const model of baselineModels) {
    assertLease();
    await model.createIndexes();
  }
}
