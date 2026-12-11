import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Notification } from "../models/notification.js";
import { StudyGroup, type StudyGroupRecord } from "../models/study-group.js";
import { assertNoContactDetails } from "../services/community-text.js";

const router = Router();
router.use(requireAuth, (_request, response, next) => { response.set("Cache-Control", "private, no-store"); next(); });

const writes = rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: { message: "Wait a moment before updating more study groups." } } });
const groupId = z.string().regex(/^[a-f\d]{24}$/i);
const meeting = z.object({
  title: z.string().trim().min(4).max(100),
  course: z.string().trim().min(2).max(80),
  location: z.string().trim().min(3).max(100),
  scheduledFor: z.iso.datetime({ offset: true }).transform(value => new Date(value)).refine(value => value > new Date(), "Choose a future meeting time."),
  capacity: z.number().int().min(2).max(200).nullable().default(null),
});

const change = z.discriminatedUnion("action", [
  meeting.extend({ action: z.literal("edit"), revision: z.number().int().nonnegative() }),
  z.object({ action: z.literal("cancel"), revision: z.number().int().nonnegative() }),
]);

function card(group: StudyGroupRecord, user: string) {
  const joined = group.participants.some(participant => String(participant) === user);
  return { id: group._id, title: group.title, course: group.course, location: group.location, scheduledFor: group.scheduledFor,
    capacity: group.capacity, participants: group.participants.length, cancelledAt: group.cancelledAt, revision: group.revision,
    isOrganizer: String(group.organizer) === user, joined };
}

function checkedMeeting(values: z.output<typeof meeting>) {
  assertNoContactDetails([values.title, values.course, values.location].join(". "), "Keep personal phone numbers and email addresses out of study invitations.");
  return values;
}

router.get("/", asyncRoute(async (request, response) => {
  const { page, mine } = z.object({ page: z.coerce.number().int().min(1).max(500).default(1), mine: z.enum(["true", "false"]).default("false") }).parse(request.query);
  const { userId, universityId } = request.auth!;
  const filter = { university: universityId, cancelledAt: null, scheduledFor: { $gt: new Date() }, ...(mine === "true" && { participants: userId }) };
  const limit = 12;
  const [groups, total] = await Promise.all([
    StudyGroup.find(filter).select("+participants").sort({ scheduledFor: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    StudyGroup.countDocuments(filter),
  ]);
  response.json({ data: groups.map(group => card(group, userId)), meta: { page, limit, total } });
}));

router.post("/", writes, asyncRoute(async (request, response) => {
  const { submissionId, ...input } = meeting.extend({ submissionId: z.uuid() }).parse(request.body);
  const { userId, universityId } = request.auth!;
  const _id = new Types.ObjectId(createHash("sha256").update(`campusfind/study-group/v1:${universityId}:${userId}:${submissionId}`).digest().subarray(0, 12));
  const group = await StudyGroup.findOneAndUpdate({ _id, organizer: userId, university: universityId }, {
    $setOnInsert: { ...checkedMeeting(input), participants: [userId] },
  }, { upsert: true, returnDocument: "after" }).select("+participants").lean();
  response.json({ data: card(group!, userId) });
}));

router.get("/:id", asyncRoute(async (request, response) => {
  const group = await StudyGroup.findOne({ _id: groupId.parse(request.params.id), university: request.auth!.universityId }).select("+participants").lean();
  if (!group) throw new AppError(404, "This study invitation is unavailable.", "STUDY_GROUP_UNAVAILABLE");
  response.json({ data: card(group, request.auth!.userId) });
}));

router.put("/:id/membership", writes, asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const _id = groupId.parse(request.params.id);
  const { joined } = z.object({ joined: z.boolean() }).parse(request.body);
  const group = await StudyGroup.findOneAndUpdate({ _id, university: universityId, cancelledAt: null, scheduledFor: { $gt: new Date() },
    ...(joined ? { $or: [{ participants: userId }, { capacity: null }, { $expr: { $lt: [{ $size: "$participants" }, "$capacity"] } }] }
      : { organizer: { $ne: userId } }),
  }, joined ? { $addToSet: { participants: userId } } : { $pull: { participants: userId } }, { returnDocument: "after" }).select("+participants").lean();
  if (!group) throw new AppError(409, joined ? "This study group is full or has closed." : "This membership can no longer be changed.", "STUDY_GROUP_MEMBERSHIP_UNAVAILABLE");
  response.json({ data: card(group, userId) });
}));

router.patch("/:id", writes, asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const filter = { _id: groupId.parse(request.params.id), university: universityId, organizer: userId };
  const input = change.parse(request.body);
  const { revision } = input;
  const details = input.action === "edit" ? checkedMeeting({
    title: input.title, course: input.course, location: input.location, scheduledFor: input.scheduledFor, capacity: input.capacity,
  }) : null;
  const current = await StudyGroup.findOne(filter).select("+participants").lean();
  if (!current) throw new AppError(404, "Only the host can change this invitation.", "STUDY_GROUP_HOST_REQUIRED");
  const alreadySaved = current.revision === revision + 1 && (details
    ? !current.cancelledAt && current.scheduledFor.getTime() === details.scheduledFor.getTime() && current.title === details.title &&
      current.course === details.course && current.location === details.location && current.capacity === details.capacity
    : Boolean(current.cancelledAt));
  const group = alreadySaved ? current : await StudyGroup.findOneAndUpdate({
    ...filter, revision, cancelledAt: null, scheduledFor: { $gt: new Date() },
    ...(details?.capacity != null && { $expr: { $lte: [{ $size: "$participants" }, details.capacity] } }),
  }, { $set: details ?? { cancelledAt: new Date() }, $inc: { revision: 1 } }, { returnDocument: "after" }).select("+participants").lean();
  if (!group) throw new AppError(409, "This invitation has changed or the new size is below the number of members. Reload it and try again.", "STUDY_GROUP_CHANGED");
  const notices = group.participants.map(String).filter(member => member !== userId).map(member => new Types.ObjectId(member)).map(user => ({ updateOne: {
    filter: { user, dedupeKey: `study-group:${group._id}:${group.revision}` },
    update: { $setOnInsert: { user, kind: "forum" as const, dedupeKey: `study-group:${group._id}:${group.revision}`,
      title: group.cancelledAt ? "Study group cancelled" : "Study group updated", message: group.title,
      actionPath: `/study-groups/${group._id}` } }, upsert: true,
  } }));
  if (notices.length) await Notification.bulkWrite(notices, { ordered: false });
  response.json({ data: card(group, userId) });
}));

export default router;
