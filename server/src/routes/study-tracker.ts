import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { Types } from "mongoose";
import { z } from "zod";
import { studyActivities, type StudyActivity } from "../config/study-tracker.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { StudySession } from "../models/study-session.js";
import { User } from "../models/user.js";

const router = Router();
router.use(requireAuth, (_request, response, next) => { response.set("Cache-Control", "private, no-store"); next(); });
const writes = rateLimit({ windowMs: 60_000, limit: 45, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: { message: "Wait a moment before logging another session." } } });
const dayMs = 86_400_000;
const campusClock = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" });

function recentDates(days: number) {
  const today = Date.parse(campusClock.format(new Date()) + "T00:00:00Z");
  return Array.from({ length: days }, (_, index) => new Date(today - (days - index - 1) * dayMs).toISOString().slice(0, 10));
}

router.get("/", asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const scope = { user: new Types.ObjectId(userId), university: new Types.ObjectId(universityId) };
  const days = recentDates(7);
  const [user, totals, recent] = await Promise.all([
    User.findById(userId).select("studyGoalMinutes").lean(),
    StudySession.aggregate<{ _id: { day: string; activity: StudyActivity }; minutes: number }>([
      { $match: { ...scope, day: { $gte: days[0], $lte: days.at(-1) } } },
      { $group: { _id: { day: "$day", activity: "$activity" }, minutes: { $sum: "$minutes" } } },
    ]),
    StudySession.find(scope).select("activity minutes day note").sort({ day: -1, createdAt: -1, _id: -1 }).limit(12).lean(),
  ]);
  const week = days.map(day => {
    const minutes = { reading: 0, revision: 0, assignment: 0 };
    for (const row of totals) if (row._id.day === day) minutes[row._id.activity] = row.minutes;
    return { day, minutes };
  });
  response.json({ data: { goal: user?.studyGoalMinutes ?? 30, today: days.at(-1), week,
    recent: recent.map(({ _id, activity, minutes, day, note }) => ({ id: _id, activity, minutes, day, note })) } });
}));

router.patch("/goal", writes, asyncRoute(async (request, response) => {
  const { goal } = z.object({ goal: z.number().int().min(5).max(480) }).parse(request.body);
  const { userId, universityId } = request.auth!;
  const updated = await User.updateOne({ _id: userId, university: universityId, suspendedAt: null }, { $set: { studyGoalMinutes: goal } });
  if (!updated.matchedCount) throw new AppError(404, "Your study goal could not be found.", "STUDY_GOAL_UNAVAILABLE");
  response.status(204).end();
}));

router.post("/sessions", writes, asyncRoute(async (request, response) => {
  const { submissionId, ...input } = z.object({
    submissionId: z.uuid(), activity: z.enum(studyActivities), minutes: z.number().int().min(1).max(720),
    note: z.string().trim().max(140).default(""), day: z.iso.date().optional(),
  }).parse(request.body);
  const { userId, universityId } = request.auth!;
  const today = recentDates(1)[0]!;
  const day = input.day ?? today;
  if (day > today) throw new AppError(422, "Choose today or an earlier date.", "STUDY_DATE_INVALID");
  const _id = new Types.ObjectId(createHash("sha256").update(`campusfind/study-session/v1:${universityId}:${userId}:${submissionId}`).digest().subarray(0, 12));
  await StudySession.updateOne({ _id, user: userId, university: universityId }, { $setOnInsert: { ...input, day } }, { upsert: true });
  response.status(204).end();
}));

router.delete("/sessions/:id", writes, asyncRoute(async (request, response) => {
  const id = z.string().regex(/^[a-f\d]{24}$/i).parse(request.params.id);
  await StudySession.deleteOne({ _id: id, user: request.auth!.userId, university: request.auth!.universityId });
  response.status(204).end();
}));

export default router;
