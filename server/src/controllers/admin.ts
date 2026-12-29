import { interactiveQueryMs } from "../config/database-policy.js";
import { randomBytes } from "node:crypto";
import { Types, type PipelineStage } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Claim } from "../models/claim.js";
import { CampusStatus } from "../models/campus-status.js";
import { AuditEvent } from "../models/audit-event.js";
import { Handover } from "../models/handover.js";
import { requestHealth } from "../services/request-health.js";
import { ForumFlag } from "../models/forum-flag.js";
import { ForumReply } from "../models/forum-reply.js";
import { ForumThread } from "../models/forum-thread.js";
import { Match } from "../models/match.js";
import { Notification } from "../models/notification.js";
import { Report } from "../models/report.js";
import { RoomMessage } from "../models/room-message.js";
import { notifyChat } from "../services/chat-state.js";
import { createDownloadUrl, getObjectMetadata } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";
import { readMatchQuality } from "../services/match-quality.js";
import { readDelivery } from "../services/delivery-metrics.js";
import { campusReturnStats } from "../pilot-returns.js";
import { recoveryCohort } from "../services/recovery-cohort.js";
import { reportingStations } from "../services/reporting-stations.js";

export const getMatchQuality = asyncRoute(async (request, response) => {
  const { days } = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }).parse(request.query);
  response.set("Cache-Control", "private, no-store");
  const since = new Date(Date.now() - days * 86_400_000);
  const [summary, delivery] = await Promise.all([
    readMatchQuality(new Types.ObjectId(request.auth!.universityId), since),
    readDelivery(days).catch(() => null),
  ]);
  response.json({ data: { days, ...summary, delivery } });
});

export const getOverview = asyncRoute(async (request, response) => {
  const query = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }).parse(request.query);
  const university = new Types.ObjectId(request.auth!.universityId);
  const end = new Date();
  end.setUTCHours(24, 0, 0, 0);
  const start = new Date(end.getTime() - query.days * 86400000);
  const overdueBefore = new Date(Date.now() - 48 * 3600_000);
  const [summary, queue, selfRecovered, cohort, openFlags] = await Promise.all([
    campusReturnStats(Report.db.db!, university, start, end),
    Claim.aggregate([{ $match: { status: { $in: ["pending", "more_evidence"] } } },
      { $lookup: { from: "matches", localField: "match", foreignField: "_id", as: "pair" } },
      { $match: { "pair.university": university } },
      { $group: { _id: null,
        total: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
        overdue: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "pending"] }, { $lt: ["$updatedAt", overdueBefore] }] }, 1, 0] } },
        awaitingEvidence: { $sum: { $cond: [{ $eq: ["$status", "more_evidence"] }, 1, 0] } },
      } }]),
    Report.countDocuments({ university, resolution: "self_recovered", isSample: { $ne: true } }),
    recoveryCohort(Report.db.db!, university, start, end),
    ForumFlag.countDocuments({ university, status: "open" }),
  ]);
  response.json({ data: { ...summary, pending: queue[0]?.total ?? 0,
    operations: { overdue: queue[0]?.overdue ?? 0, awaitingEvidence: queue[0]?.awaitingEvidence ?? 0, openFlags, health: requestHealth.snapshot() },
    selfRecovered, cohort, stations: reportingStations() } });
});

export const getHandoverAgenda = asyncRoute(async (request, response) => {
  const { day } = z.object({ day: z.iso.date() }).parse(request.query);
  const start = new Date(day + "T00:00:00+01:00");
  const rows = await Handover.aggregate([
    { $match: { pickupHours: null, scheduledFor: { $gte: start, $lt: new Date(start.getTime() + 86400000) } } },
    { $lookup: { from: "claims", localField: "claim", foreignField: "_id", as: "case" } }, { $unwind: "$case" },
    { $lookup: { from: "matches", localField: "case.match", foreignField: "_id", as: "pair" } }, { $unwind: "$pair" },
    { $match: { "pair.university": new Types.ObjectId(request.auth!.universityId) } },
    { $lookup: { from: "reports", localField: "pair.foundReport", foreignField: "_id", as: "item" } },
    { $sort: { scheduledFor: 1, _id: 1 } },
    { $project: { title: { $arrayElemAt: ["$item.title", 0] }, scheduledFor: 1, handoverPoint: 1, completedAt: 1 } },
  ]);
  response.json({ data: rows });
});

async function upsertNotification(input: {
  user: string | Types.ObjectId;
  kind: "claim" | "handover";
  title: string;
  message: string;
  actionPath: string;
  dedupeKey: string;
}) {
  try {
    await Notification.updateOne(
      { user: input.user, dedupeKey: input.dedupeKey },
      { $setOnInsert: input },
      { upsert: true },
    );
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
  }
}

export const listAuditEvents = asyncRoute(async (request, response) => {
  const query = z.object({
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    action: z.string().trim().min(1).max(80).optional(),
  }).parse(request.query);
  const filter = {
    university: request.auth!.universityId,
    ...(query.action ? { action: query.action } : {}),
  };
  const [events, total] = await Promise.all([
    AuditEvent.find(filter)
      .populate("actor", "fullName email role")
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    AuditEvent.countDocuments(filter),
  ]);
  response.json({ data: events, meta: { page: query.page, limit: query.limit, total } });
});

export const listForumFlags = asyncRoute(async (request, response) => {
  const query = z.object({
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  }).parse(request.query);
  const [flags, total] = await Promise.all([
    ForumFlag.find({ status: "open", university: request.auth!.universityId })
      .select("+details")
      .populate("reporter", "fullName email")
      .sort({ createdAt: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    ForumFlag.countDocuments({ status: "open", university: request.auth!.universityId }),
  ]);
  const threadIds = flags.filter((flag) => flag.targetType === "thread").map((flag) => flag.targetId);
  const replyIds = flags.filter((flag) => flag.targetType === "reply").map((flag) => flag.targetId);
  const statusIds = flags.filter(flag => flag.targetType === "status").map(flag => flag.targetId);
  const messageIds = flags.filter(flag => flag.targetType === "room_message").map(flag => flag.targetId);
  const [threads, replies, statuses, messages] = await Promise.all([
    ForumThread.find({ _id: { $in: threadIds }, university: request.auth!.universityId }).populate("author", "fullName").populate("topic", "title slug").lean(),
    ForumReply.find({ _id: { $in: replyIds } })
      .populate("thread", "_id", undefined, { university: request.auth!.universityId })
      .populate("author", "fullName").lean(),
    CampusStatus.find({ _id: { $in: statusIds }, university: request.auth!.universityId, hiddenAt: null, expiresAt: { $gt: new Date() } })
      .select("body +imageKey").lean(),
    RoomMessage.find({ _id: { $in: messageIds }, university: request.auth!.universityId, hiddenAt: null }).select("body room").lean(),
  ]);
  const targetById = new Map<string, unknown>([
    ...threads.map((thread) => [thread._id.toString(), thread] as const),
    ...replies.filter(reply => reply.thread).map(reply => [reply._id.toString(), { ...reply, thread: reply.thread._id }] as const),
    ...statuses.map(status => [status._id.toString(), { id: status._id, body: status.body, hasPhoto: Boolean(status.imageKey) }] as const),
    ...messages.map(message => [message._id.toString(), { id: message._id, body: message.body, room: message.room }] as const),
  ]);
  const data = flags.map((flag) => ({ ...flag, target: targetById.get(flag.targetId.toString()) || null }));
  response.json({ data, meta: { page: query.page, limit: query.limit, total } });
});

export const reviewForumFlag = asyncRoute(async (request, response) => {
  if (!Types.ObjectId.isValid(String(request.params.flagId))) throw new AppError(404, "Open forum report not found.", "FORUM_FLAG_NOT_FOUND");
  const input = z.object({
    action: z.enum(["dismiss", "hide", "lock"]),
    reviewNote: z.string().trim().min(3).max(500),
  }).parse(request.body);
  const flag = await ForumFlag.findOne({ _id: request.params.flagId, university: request.auth!.universityId, status: "open" }).select("+details +reviewNote");
  if (!flag) throw new AppError(404, "Open forum report not found.", "FORUM_FLAG_NOT_FOUND");
  if (input.action === "lock" && flag.targetType !== "thread") {
    throw new AppError(422, "Only a discussion can be locked.", "INVALID_FORUM_MODERATION_ACTION");
  }
  if (input.action === "hide") {
    if (flag.targetType === "thread") {
      const current = await ForumThread.findOne({ _id: flag.targetId, university: request.auth!.universityId }).select("status");
      if (!current) throw new AppError(404, "The reported forum content no longer exists.", "FORUM_CONTENT_NOT_FOUND");
      if (current.status !== "hidden") await ForumThread.updateOne({ _id: flag.targetId, university: request.auth!.universityId, status: { $ne: "hidden" } }, { status: "hidden" });
    } else if (flag.targetType === "status") {
      await CampusStatus.updateOne({ _id: flag.targetId, university: request.auth!.universityId, hiddenAt: null },
        { $set: { hiddenAt: new Date() } });
    } else if (flag.targetType === "room_message") {
      const message = await RoomMessage.findOneAndUpdate({ _id: flag.targetId, university: request.auth!.universityId, hiddenAt: null },
        { $set: { hiddenAt: new Date() } }).select("room").lean();
      if (message) notifyChat({ university: request.auth!.universityId, kind: "room", conversation: message.room });
    } else {
      const current = await ForumReply.findById(flag.targetId).select("thread status");
      if (!current || !await ForumThread.exists({ _id: current.thread, university: request.auth!.universityId })) {
        throw new AppError(404, "The reported forum content no longer exists.", "FORUM_CONTENT_NOT_FOUND");
      }
      if (current.status === "visible") {
        const hidden = await ForumReply.findOneAndUpdate({ _id: flag.targetId, thread: current.thread, status: "visible" }, { status: "hidden" }).select("thread");
        if (hidden) await ForumThread.updateOne({ _id: hidden.thread, replyCount: { $gt: 0 } }, { $inc: { replyCount: -1 } });
      }
    }
  } else if (input.action === "lock") {
    const locked = await ForumThread.findOneAndUpdate({ _id: flag.targetId, university: request.auth!.universityId, status: { $ne: "hidden" } }, { status: "locked" });
    if (!locked) throw new AppError(404, "The reported discussion no longer exists.", "FORUM_CONTENT_NOT_FOUND");
  }
  flag.status = input.action === "dismiss" ? "dismissed" : "resolved";
  flag.reviewer = new Types.ObjectId(request.auth!.userId);
  flag.reviewNote = input.reviewNote;
  flag.reviewedAt = new Date();
  await flag.save();
  await AuditEvent.create({
    university: request.auth!.universityId,
    actor: request.auth!.userId,
    action: `forum.flag.${input.action}`,
    targetType: `forum_${flag.targetType}`,
    targetId: flag.targetId.toString(),
    metadata: { flagId: flag.id, reason: flag.reason, reviewNote: input.reviewNote },
    ipAddress: request.ip,
  });
  response.json({ data: { id: flag.id, status: flag.status, action: input.action } });
});

export const listClaims = asyncRoute(async (request, response) => {
  const status = z.enum(["pending", "approved", "rejected", "more_evidence"]).optional().parse(request.query.status);
  const query = z.object({
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  }).parse(request.query);
  const scopePipeline: PipelineStage[] = [
    { $match: status ? { status } : { status: { $in: ["pending", "more_evidence"] } } },
    { $lookup: { from: Match.collection.name, localField: "match", foreignField: "_id", as: "case" } },
    { $unwind: "$case" },
    { $match: { "case.university": new Types.ObjectId(request.auth!.universityId) } },
  ];
  const [queue] = await Claim.aggregate<{
    page: { _id: Types.ObjectId }[]; counts: { total: number }[];
  }>([...scopePipeline,
    { $project: { _id: 1, createdAt: 1 } },
    { $facet: {
      page: [{ $sort: { createdAt: 1, _id: 1 } }, { $skip: (query.page - 1) * query.limit }, { $limit: query.limit }],
      counts: [{ $count: "total" }],
    } },
  ]).option({ maxTimeMS: interactiveQueryMs });
  const total = queue?.counts[0]?.total ?? 0;
  const meta = { page: query.page, limit: query.limit, total };
  if (!queue?.page.length) { response.json({ data: [], meta }); return; }

  const university = new Types.ObjectId(request.auth!.universityId);
  type Reference = { _id: Types.ObjectId };
  type ReviewMatch = { foundReport: Reference | null; lostReport: Reference | null };
  const candidates = await Claim.find({ _id: { $in: queue.page.map(claim => claim._id) } })
    .select("+privateDetail +proofUrls +proofKeys +reviewNote +evidenceHistory +assessment")
    .populate({ path: "claimant", match: { university }, select: "fullName matricNumber verified" })
    .populate<{ match: ReviewMatch | null }>({
      path: "match", match: { university }, select: "score scoringVersion lostReport foundReport",
      populate: [
        { path: "lostReport", match: { university }, select: "title category publicDescription location happenedAt" },
        { path: "foundReport", match: { university }, select: "+privateDetails title category publicDescription location happenedAt +pickupDesk" },
      ],
    })
    .sort({ createdAt: 1, _id: 1 }).maxTimeMS(interactiveQueryMs).lean();
  const claims = candidates.filter(claim => claim.claimant && claim.match?.lostReport && claim.match.foundReport);
  const foundId = (claim: typeof claims[number]) => claim.match?.foundReport?._id;
  const foundIds = claims.map(foundId).filter(id => id != null);
  type Competing = { id: Types.ObjectId; status: string; privateDetail: string; privateMark?: string };
  // Start with the indexed items on this page instead of joining every claim on campus.
  const pendingByItem = await Match.aggregate<{ _id: Types.ObjectId; claims: Competing[] }>([
    { $match: { university, foundReport: { $in: foundIds } } },
    { $lookup: { from: Claim.collection.name, localField: "_id", foreignField: "match", as: "claim",
      pipeline: [
        { $match: { status: { $in: ["pending", "more_evidence", "approved"] } } },
        { $project: { _id: 0, id: "$_id", status: 1, privateDetail: 1, privateMark: "$assessment.privateMark" } },
      ],
    } },
    { $unwind: "$claim" },
    { $group: { _id: "$foundReport", claims: { $push: "$claim" } } },
  ]).option({ maxTimeMS: interactiveQueryMs });
  const related = new Map(pendingByItem.map(group => [String(group._id), group.claims]));
  response.json({ data: claims.map((claim) => {
    const { proofKeys, evidenceHistory, ...safeClaim } = claim;
    return {
      ...safeClaim,
      competing: (related.get(String(foundId(claim))) || []).filter(other => String(other.id) !== String(claim._id)),
      proofCount: proofKeys?.length || 0,
      evidenceHistory: evidenceHistory?.map((version) => ({
        privateDetail: version.privateDetail,
        proofUrls: version.proofUrls,
        submittedAt: version.submittedAt,
      })),
    };
  }), meta });
});

export const getClaimEvidence = asyncRoute(async (request, response) => {
  const index = z.coerce.number().int().min(0).max(4).parse(request.params.index);
  const claim = await Claim.findById(request.params.claimId).select("claimant match +proofKeys").lean();
  if (!claim) throw new AppError(404, "Claim not found.", "CLAIM_NOT_FOUND");
  const match = await Match.findOne({ _id: claim.match, university: request.auth!.universityId }).select("_id").lean();
  if (!match) throw new AppError(404, "Claim not found in your university.", "CLAIM_NOT_FOUND");
  const key = claim.proofKeys?.[index];
  if (!key || !claim.claimant || !isSafeUploadKey(key, "claim-evidence", claim.claimant.toString())) {
    throw new AppError(404, "Evidence not found.", "EVIDENCE_NOT_FOUND");
  }
  const metadata = await getObjectMetadata(key);
  if (!metadata.contentType || metadata.contentLength == null || metadata.contentLength > maxUploadBytes) {
    throw new AppError(404, "Evidence not found.", "EVIDENCE_NOT_FOUND");
  }
  await AuditEvent.create({
    university: request.auth!.universityId,
    actor: request.auth!.userId,
    action: "claim.evidence_viewed",
    targetType: "claim",
    targetId: claim._id.toString(),
    metadata: { evidenceIndex: index },
    ipAddress: request.ip,
  });
  response.json({ data: { url: await createDownloadUrl(key, 300), expiresInSeconds: 300 } });
});

const reviewSchema = z.object({
  status: z.enum(["approved", "rejected", "more_evidence"]),
  reviewNote: z.string().trim().min(3).max(1000),
  handoverPoint: z.string().trim().min(3).max(150).optional(),
  scheduledFor: z.coerce.date().optional(),
});

export const reviewClaim = asyncRoute(async (request, response) => {
  const input = reviewSchema.parse(request.body);
  const university = request.auth!.universityId;
  const claim = await Claim.findById(request.params.claimId).select("+privateDetail +reviewNote");
  if (!claim) throw new AppError(404, "Claim not found.", "CLAIM_NOT_FOUND");
  if (claim.status !== "pending" && claim.status !== "more_evidence") {
    throw new AppError(409, "This claim already has a final decision.", "CLAIM_ALREADY_REVIEWED");
  }
  const match = await Match.findOne({ _id: claim.match, university });
  if (!match) throw new AppError(403, "This claim belongs to another university.", "FORBIDDEN");
  if (input.status === "approved") {
    const other = await Match.exists({ foundReport: match.foundReport, _id: { $ne: match._id }, status: "approved" });
    const openItem = await Report.findOne({ _id: match.foundReport, university, status: { $in: ["open", "matched", "claimed"] } })
      .select("_id +pickupDesk").lean();
    if (other || !openItem) throw new AppError(409, "This item is closed or already assigned for handover.", "ITEM_UNAVAILABLE");
    if (!openItem.pickupDesk && (!input.handoverPoint || !input.scheduledFor)) {
      throw new AppError(422, "An approved claim needs a handover point and time.", "HANDOVER_REQUIRED");
    }
    if (!openItem.pickupDesk && input.scheduledFor && input.scheduledFor <= new Date()) {
      throw new AppError(422, "Choose a future time for the handover.", "HANDOVER_TIME_INVALID");
    }
  }
  const previousClaimStatus = claim.status;
  const previousMatchStatus = match.status;
  const reviewedAt = new Date();
  const reviewedClaim = await Claim.findOneAndUpdate(
    { _id: claim._id, status: { $in: ["pending", "more_evidence"] } },
    { $set: { status: input.status, reviewNote: input.reviewNote, reviewer: request.auth!.userId, reviewedAt } },
    { returnDocument: "after" },
  );
  if (!reviewedClaim) throw new AppError(409, "Another reviewer has already updated this claim.", "CLAIM_ALREADY_REVIEWED");

  const nextMatchStatus = input.status === "approved" ? "approved" : input.status === "rejected" ? "rejected" : "reviewing";
  const reviewedMatch = await Match.findOneAndUpdate(
    { _id: match._id, university: request.auth!.universityId, status: { $in: ["suggested", "reviewing"] } },
    { $set: { status: nextMatchStatus } },
    { returnDocument: "after" },
  );
  if (!reviewedMatch) {
    await Claim.updateOne(
      { _id: claim._id, status: input.status, reviewer: request.auth!.userId },
      { $set: { status: previousClaimStatus }, $unset: { reviewer: 1, reviewedAt: 1, reviewNote: 1 } },
    );
    throw new AppError(409, "This possible match has already been decided.", "MATCH_ALREADY_DECIDED");
  }

  const existingHandover = input.status === "approved" ? await Handover.exists({ claim: claim._id }) : null;
  const noticeKeys: string[] = [];
  let deskPickup = false;
  try {
    if (input.status === "approved") {
      const reserved = await Report.updateMany({
        _id: { $in: [match.foundReport, match.lostReport] }, university: request.auth!.universityId,
        status: { $in: ["open", "matched", "claimed"] }, handoverClaim: null,
      }, { $set: { handoverClaim: claim._id } });
      if (reserved.modifiedCount !== 2) throw new AppError(409, "A report is closed or assigned to another handover.", "ITEM_UNAVAILABLE");
      const foundReport = await Report.findOne({ _id: match.foundReport, university }).select("reporter +pickupDesk").lean();
      const desk = foundReport?.pickupDesk;
      deskPickup = Boolean(desk);
      const handover = await Handover.findOneAndUpdate(
        { claim: claim._id },
        {
          $setOnInsert: {
            claim: claim._id,
            foundReport: match.foundReport,
            handoverPoint: desk?.location ?? input.handoverPoint,
            scheduledFor: desk ? reviewedAt : input.scheduledFor,
            ...(desk && { pickupHours: desk.hours, pickupReceivedAt: desk.receivedAt }),
            auditCode: `CF-${randomBytes(4).toString("hex").toUpperCase()}`,
          },
        },
        { upsert: true, returnDocument: "after", includeResultMetadata: false },
      );
      if (!handover) throw new Error("Handover could not be created.");
      const recipients = new Set([claim.claimant.toString(), foundReport?.reporter.toString()].filter((value): value is string => Boolean(value)));
      for (const user of recipients) {
        const dedupeKey = `handover:${handover.id}:${user}`;
        noticeKeys.push(dedupeKey);
        await upsertNotification({
          user,
          kind: "handover",
          title: desk ? "Campus pickup approved" : "A handover has been scheduled",
          message: desk ? (user === String(claim.claimant)
            ? `Collect your item at ${desk.location} during ${desk.hours}. Open this alert for your pickup code.`
            : `Campus staff will return the item from ${desk.location}.`)
            : `Meet at ${handover.handoverPoint} on ${handover.scheduledFor.toISOString()}. Confirm the transfer in CampusFind after it happens.`,
          actionPath: `/handovers/${handover.id}`,
          dedupeKey,
        });
      }
    } else {
      const dedupeKey = `claim:${claim.id}:${input.status}:${reviewedAt.toISOString()}`;
      noticeKeys.push(dedupeKey);
      await upsertNotification({
        user: claim.claimant,
        kind: "claim",
        title: input.status === "rejected" ? "Claim not approved" : "More evidence is needed",
        message: input.reviewNote,
        actionPath: `/claims/${claim._id}`,
        dedupeKey,
      });
    }
    await AuditEvent.create({
      university: request.auth!.universityId,
      actor: request.auth!.userId,
      action: `claim.${input.status}`,
      targetType: "claim",
      targetId: claim.id,
      metadata: { previousState: previousClaimStatus, newState: input.status, reviewNote: input.reviewNote,
        ...(input.status === "approved" && (deskPickup ? { deskPickup } : { handoverPoint: input.handoverPoint, scheduledFor: input.scheduledFor })) },
      ipAddress: request.ip,
    });
  } catch (error) {
    await Promise.allSettled([
      Claim.updateOne(
        { _id: claim._id, status: input.status, reviewer: request.auth!.userId },
        { $set: { status: previousClaimStatus }, $unset: { reviewer: 1, reviewedAt: 1, reviewNote: 1 } },
      ),
      Match.updateOne({ _id: match._id, university: request.auth!.universityId, status: nextMatchStatus }, { $set: { status: previousMatchStatus } }),
      Notification.deleteMany({ dedupeKey: { $in: noticeKeys } }),
      ...(input.status === "approved" ? [Report.updateMany({ handoverClaim: claim._id }, { $unset: { handoverClaim: 1 } })] : []),
      ...(existingHandover ? [] : [Handover.deleteOne({ claim: claim._id })]),
    ]);
    if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new AppError(409, "Another claim was approved for this item.", "ITEM_UNAVAILABLE");
    throw error;
  }
  response.json({ data: { id: reviewedClaim.id, status: reviewedClaim.status, reviewedAt: reviewedClaim.reviewedAt, deskPickup } });
});
