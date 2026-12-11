import { bindCampusDatabase, ensureLocalCampus } from "./config/campus.js";
import { env } from "./config/env.js";
import mongoose from "mongoose";
import { connectDatabase } from "./config/database.js";
import { AuditEvent } from "./models/audit-event.js";
import { CampusFollow } from "./models/campus-follow.js";
import { CampusStatus, CampusStatusReaction } from "./models/campus-status.js";
import { ChatMessage } from "./models/chat-message.js";
import { ChatMember, ChatTyping } from "./models/chat-member.js";
import { Claim } from "./models/claim.js";
import { EmailVerification } from "./models/email-verification.js";
import { ForumFlag } from "./models/forum-flag.js";
import { ForumReply } from "./models/forum-reply.js";
import { ForumThread } from "./models/forum-thread.js";
import { ForumTopic } from "./models/forum-topic.js";
import { Handover } from "./models/handover.js";
import { Match } from "./models/match.js";
import { MatchingJob } from "./models/matching-job.js";
import { Notification } from "./models/notification.js";
import { PushDevice } from "./models/push-device.js";
import { OAuthAttempt } from "./models/oauth-attempt.js";
import { Report } from "./models/report.js";
import { RoomMessage } from "./models/room-message.js";
import { ReportWatch } from "./models/report-watch.js";
import { StudyGroup } from "./models/study-group.js";
import { StudySession } from "./models/study-session.js";
import { University } from "./models/university.js";
import { UserSession } from "./models/user-session.js";
import { User } from "./models/user.js";

const models = [
  User,
  UserSession,
  University,
  EmailVerification,
  OAuthAttempt,
  Report,
  ReportWatch,
  Match,
  Claim,
  Handover,
  Notification,
  PushDevice,
  ChatMessage,
  ChatMember,
  ChatTyping,
  RoomMessage,
  ForumTopic,
  ForumThread,
  ForumReply,
  ForumFlag,
  CampusFollow,
  CampusStatus,
  CampusStatusReaction,
  StudyGroup,
  StudySession,
  AuditEvent,
  MatchingJob,
];

async function migrate() {
  await connectDatabase();
  try {
    await bindCampusDatabase();
    await ensureLocalCampus();
    // Backfill ownership constraints on handovers created before the found-report index.
    for await (const handover of Handover.find({ $or: [
      { foundReport: null }, { completedAt: null }, ...(env.CHAT_RETENTION_DAYS ? [{ completedAt: { $ne: null } }] : []),
    ] }).cursor()) {
      const claim = await Claim.findById(handover.claim).select("match").lean();
      if (!claim) continue;
      const match = await Match.findById(claim.match).select("foundReport lostReport").lean();
      if (!match) continue;
      if (!handover.foundReport) await Handover.updateOne({ _id: handover._id }, { foundReport: match.foundReport });
      if (!handover.completedAt) {
        const reserved = await Report.updateMany({
          _id: { $in: [match.lostReport, match.foundReport] },
          $or: [{ handoverClaim: null }, { handoverClaim: handover.claim }],
        }, { $set: { handoverClaim: handover.claim } });
        if (reserved.matchedCount !== 2) throw new Error("An active handover has conflicting or missing reports. Reconcile the case before retrying.");
      }
      if (handover.completedAt && env.CHAT_RETENTION_DAYS) {
        const expiresAt = new Date(handover.completedAt.getTime() + env.CHAT_RETENTION_DAYS * 86400000);
        await ChatMessage.updateMany({ match: claim.match, expiresAt: null }, { expiresAt });
      }
    }
    // Original forum records predate campus scoping and belong to UI.
    const original = await University.findOne({ shortName: "UI" }).select("_id");
    if (original) {
      await ForumThread.updateMany({ university: null }, { university: original._id });
      await ForumFlag.updateMany({ university: null }, { university: original._id });
    }
    for (const databaseModel of models) {
      await databaseModel.createIndexes();
      console.info(`Ensured indexes for ${databaseModel.modelName}.`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

migrate().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(`CampusFind index migration failed (${errorName}). Check for duplicate records before retrying.`);
  process.exitCode = 1;
  void mongoose.disconnect();
});
