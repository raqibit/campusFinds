import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { Types } from "mongoose";
import { z } from "zod";
import { statusLifetimeMs, statusReactions, statusTextLimit, statusTones } from "../config/campus-status.js";
import { campusMemberScopes } from "../config/profile-options.js";
import { AppError, asyncRoute } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { CampusFollow } from "../models/campus-follow.js";
import { CampusStatus, CampusStatusReaction } from "../models/campus-status.js";
import { ForumFlag, forumFlagReasons } from "../models/forum-flag.js";
import { StudyGroup } from "../models/study-group.js";
import { sharedCampusProfiles, User } from "../models/user.js";
import { assertNoContactDetails } from "../services/community-text.js";
import { createPublicImageUrl, getObjectMetadata } from "../services/object-storage.js";
import { isSafeUploadKey } from "../services/storage-keys.js";

const router = Router();
router.use(requireAuth, (_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

const statusPostLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: 10,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "STATUS_RATE_LIMITED", message: "Please wait before posting another status." } },
});

const statusReactionLimiter = rateLimit({
  windowMs: 60_000,
  limit: 45,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "STATUS_REACTION_RATE_LIMITED", message: "Please wait before sending another reaction." } },
});

const publishSchema = z.object({
  submissionId: z.uuid(),
  body: z.string().trim().max(statusTextLimit).default(""),
  tone: z.enum(statusTones).default("sage"),
  imageKey: z.string().min(1).max(500).optional(),
  studyGroupId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
}).refine(input => Boolean(input.body || input.imageKey || input.studyGroupId), "Write a status or add a photo.");

function visibleStatuses(university: string) {
  return { university, hiddenAt: null, expiresAt: { $gt: new Date() } };
}

function statusUnavailable() {
  return new AppError(404, "This status has expired or been removed.", "STATUS_NOT_FOUND");
}

function activeMembers(university: string) {
  return { university, verified: true, suspendedAt: null };
}

async function findVisibleStatus(id: string, university: string) {
  if (!Types.ObjectId.isValid(id)) throw statusUnavailable();
  const status = await CampusStatus.findOne({ _id: id, ...visibleStatuses(university) }).select("+imageKey").lean();
  if (!status) throw statusUnavailable();
  const author = await User.findOne({ _id: status.author, ...activeMembers(university) }).select("fullName +profile").lean();
  if (!author) throw statusUnavailable();
  return { status, author };
}

function publicAuthor(author: { _id: Types.ObjectId; fullName: string; profile?: { visibility?: string | null } | null }) {
  return { id: author._id, name: author.fullName, profileAvailable: author.profile?.visibility === "campus" };
}

function statusCard(status: Pick<Awaited<ReturnType<typeof findVisibleStatus>>["status"], "_id" | "body" | "tone" | "imageKey" | "studyGroup" | "createdAt" | "expiresAt">,
  author: Parameters<typeof publicAuthor>[0]) {
  return {
    id: status._id,
    body: status.body,
    tone: status.tone,
    hasPhoto: Boolean(status.imageKey),
    ...(status.studyGroup && { studyGroupId: status.studyGroup }),
    author: publicAuthor(author),
    createdAt: status.createdAt,
    expiresAt: status.expiresAt,
  };
}

function duplicateKey(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

router.get("/", asyncRoute(async (request, response) => {
  const { page, limit, scope } = z.object({
    page: z.coerce.number().int().min(1).max(500).default(1),
    limit: z.coerce.number().int().min(1).max(40).default(12),
    scope: z.enum(campusMemberScopes).default("campus"),
  }).parse(request.query);
  const { universityId: university, userId } = request.auth!;
  const following = scope === "following";
  const authorFilter = following ? sharedCampusProfiles(university) : activeMembers(university);
  const followed = following ? await CampusFollow.distinct("member", { university, follower: userId }) : undefined;
  const campus = new Types.ObjectId(university);
  type Entry = Parameters<typeof statusCard>[0] & { member: Parameters<typeof publicAuthor>[0] };
  // Apply membership and privacy before pagination. A hidden author must not
  // produce an empty first page or contribute to the public count.
  const [result] = await CampusStatus.aggregate<{ entries: Entry[]; totals: { count: number }[] }>([
    { $match: { ...visibleStatuses(university), university: campus, ...(followed && { author: { $in: followed } }) } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $lookup: {
      from: User.collection.name, localField: "author", foreignField: "_id", as: "member",
      pipeline: [
        { $match: { ...authorFilter, university: campus } },
        { $project: { fullName: 1, "profile.visibility": 1 } },
      ],
    } },
    { $unwind: "$member" },
    { $facet: {
      entries: [{ $skip: (page - 1) * limit }, { $limit: limit }],
      totals: [{ $count: "count" }],
    } },
  ]);
  const { entries, totals } = result ?? { entries: [], totals: [] };
  const total = totals[0]?.count ?? 0;
  const ownIds = entries.filter(entry => String(entry.member._id) === userId).map(entry => entry._id);
  const counts = ownIds.length ? await CampusStatusReaction.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { status: { $in: ownIds } } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]) : [];
  const reactionsByStatus = new Map(counts.map(row => [String(row._id), row.count]));
  const data = entries.map(entry => ({
    ...statusCard(entry, entry.member),
    ...(String(entry.member._id) === userId && { reactionCount: reactionsByStatus.get(String(entry._id)) ?? 0 }),
  }));
  response.json({ data, meta: { page, limit, total } });
}));

router.post("/", statusPostLimiter, asyncRoute(async (request, response) => {
  const { body, tone, imageKey, studyGroupId, submissionId } = publishSchema.parse(request.body);
  assertNoContactDetails(body, "Keep phone numbers and email addresses out of your status.", "STATUS_CONTACT_DETAILS_BLOCKED");
  const { userId, universityId } = request.auth!;
  const id = new Types.ObjectId(createHash("sha256").update(`campusfind/status/v1:${universityId}:${userId}:${submissionId}`).digest().subarray(0, 12));
  const existing = await CampusStatus.findOne({ _id: id, university: universityId, author: userId }).select("hiddenAt expiresAt").lean();
  if (existing) {
    if (existing.hiddenAt || existing.expiresAt <= new Date()) throw statusUnavailable();
    response.status(200).json({ data: { id, expiresAt: existing.expiresAt } });
    return;
  }
  if (imageKey) {
    if (!isSafeUploadKey(imageKey, "status-media", userId)) {
      throw new AppError(403, "This photo upload does not belong to your account.", "STATUS_MEDIA_FORBIDDEN");
    }
    const metadata = await getObjectMetadata(imageKey);
    if (metadata.contentType !== "image/jpeg" || !metadata.contentLength) {
      throw new AppError(422, "Choose a valid status photo.", "INVALID_STATUS_PHOTO");
    }
  }
  if (studyGroupId && !await StudyGroup.exists({ _id: studyGroupId, university: universityId, participants: userId, cancelledAt: null, scheduledFor: { $gt: new Date() } })) {
    throw new AppError(404, "Join an upcoming study group before sharing its invitation.", "STUDY_GROUP_UNAVAILABLE");
  }
  try {
    const expiresAt = new Date(Date.now() + statusLifetimeMs);
    await CampusStatus.create({ _id: id, author: userId, university: universityId, body, tone, imageKey, studyGroup: studyGroupId, expiresAt });
    response.status(201).json({ data: { id, expiresAt } });
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    const saved = await CampusStatus.findOne({ _id: id, ...visibleStatuses(universityId) }).select("expiresAt").lean();
    if (!saved) throw statusUnavailable();
    response.status(200).json({ data: { id, expiresAt: saved.expiresAt } });
  }
}));

router.get("/:id/photo", asyncRoute(async (request, response) => {
  const { status } = await findVisibleStatus(String(request.params.id), request.auth!.universityId);
  const seconds = Math.floor((status.expiresAt.getTime() - Date.now()) / 1000);
  if (!status.imageKey || seconds < 1) throw statusUnavailable();
  response.redirect(302, await createPublicImageUrl(status.imageKey, Math.min(60, seconds)));
}));

router.get("/:id", asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const { status, author } = await findVisibleStatus(String(request.params.id), universityId);
  const memberFilter = { status: status._id };
  const mine = String(author._id) === userId;
  const [counts, reaction, latest] = await Promise.all([
    CampusStatusReaction.aggregate<{ _id: string; count: number }>([
      { $match: memberFilter },
      { $group: { _id: "$reaction", count: { $sum: 1 } } },
    ]),
    CampusStatusReaction.findOne({ ...memberFilter, member: userId }).select("reaction").lean(),
    mine ? CampusStatusReaction.find(memberFilter).sort({ updatedAt: -1, _id: -1 }).limit(25).lean() : [],
  ]);
  const reactors = latest.length ? await User.find({
    _id: { $in: latest.map(row => row.member) },
    ...activeMembers(universityId),
  }).select("fullName +profile").lean() : [];
  const people = new Map(reactors.map(person => [String(person._id), person]));
  response.json({ data: {
    ...statusCard(status, author),
    reactions: Object.fromEntries(counts.map(row => [row._id, row.count])),
    myReaction: reaction?.reaction ?? null,
    ...(mine && { recentReactions: latest.flatMap(row => {
      const person = people.get(String(row.member));
      return person ? [{ member: publicAuthor(person), reaction: row.reaction }] : [];
    }) }),
  } });
}));

router.put("/:id/reaction", statusReactionLimiter, asyncRoute(async (request, response) => {
  const { reaction } = z.object({ reaction: z.enum(statusReactions).nullable() }).parse(request.body);
  const { userId, universityId } = request.auth!;
  const { status } = await findVisibleStatus(String(request.params.id), universityId);
  if (String(status.author) === userId) throw new AppError(403, "Your status is open for other students to react.", "STATUS_SELF_REACTION");
  const filter = { status: status._id, member: userId };
  if (reaction === null) await CampusStatusReaction.deleteOne(filter);
  else {
    const update = { $set: { reaction, expiresAt: status.expiresAt } };
    try { await CampusStatusReaction.updateOne(filter, update, { upsert: true }); }
    catch (error) {
      if (!duplicateKey(error)) throw error;
      await CampusStatusReaction.updateOne(filter, update);
    }
  }
  response.status(204).end();
}));

router.post("/:id/flags", statusReactionLimiter, asyncRoute(async (request, response) => {
  const input = z.object({ reason: z.enum(forumFlagReasons), details: z.string().trim().max(500).optional() }).parse(request.body);
  const { userId, universityId } = request.auth!;
  const { status } = await findVisibleStatus(String(request.params.id), universityId);
  if (String(status.author) === userId) throw new AppError(403, "Use Delete status to remove your own update.", "STATUS_SELF_REPORT");
  try {
    const flag = await ForumFlag.create({ university: universityId, targetType: "status", targetId: status._id, reporter: userId, ...input });
    response.status(201).json({ data: { id: flag.id, status: flag.status } });
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    throw new AppError(409, "You have already reported this status.", "FORUM_REPORT_EXISTS");
  }
}));

router.delete("/:id", asyncRoute(async (request, response) => {
  const { universityId, userId } = request.auth!;
  const id = String(request.params.id);
  if (!Types.ObjectId.isValid(id)) throw statusUnavailable();
  const deleted = await CampusStatus.updateOne({ _id: id, university: universityId, author: userId, hiddenAt: null }, {
    $set: { hiddenAt: new Date() },
  });
  if (!deleted.matchedCount && !await CampusStatus.exists({ _id: id, university: universityId, author: userId })) throw statusUnavailable();
  response.status(204).end();
}));

export default router;
