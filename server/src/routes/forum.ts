import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { ForumFlag } from "../models/forum-flag.js";
import { ForumReply } from "../models/forum-reply.js";
import { ForumThread } from "../models/forum-thread.js";
import { ForumTopic } from "../models/forum-topic.js";
import { Notification } from "../models/notification.js";
import { assertNoContactDetails } from "../services/community-text.js";

const router = Router();
router.use(requireAuth);

const defaultTopics = [
  {
    slug: "fun-and-interests",
    title: "Fun & Interests",
    description: "Campus life, hobbies, events, recommendations, and light-hearted conversation.",
    kind: "fun" as const,
    position: 1,
  },
  {
    slug: "studies-and-study-groups",
    title: "Studies & Study Groups",
    description: "Find study partners, share learning tips, and discuss classes and projects.",
    kind: "studies" as const,
    position: 2,
  },
];
let defaultTopicSetup: Promise<void> | null = null;

const postLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "FORUM_RATE_LIMITED", message: "Please wait before posting again." } },
});
const discussionPage = z.object({
  page: z.coerce.number().int().positive().max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

async function ensureDefaultTopics() {
  if (!defaultTopicSetup) {
    defaultTopicSetup = Promise.all(defaultTopics.map(async (topic) => {
      try {
        await ForumTopic.updateOne({ slug: topic.slug }, { $setOnInsert: topic }, { upsert: true });
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
      }
    })).then(() => undefined).catch((error: unknown) => {
      defaultTopicSetup = null;
      throw error;
    });
  }
  await defaultTopicSetup;
}

async function findTopic(slug: string) {
  await ensureDefaultTopics();
  const topic = await ForumTopic.findOne({ slug, active: true }).lean();
  if (!topic) throw new AppError(404, "Forum topic not found.", "FORUM_TOPIC_NOT_FOUND");
  return topic;
}

async function readDiscussions(universityId: string, topics: Types.ObjectId[], query: z.infer<typeof discussionPage>) {
  const filter = { university: universityId, topic: { $in: topics }, status: { $in: ["open", "locked"] as const } };
  const [threads, total] = await Promise.all([
    ForumThread.find(filter)
      .populate("author", "fullName role")
      .sort({ lastActivityAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit).lean(),
    ForumThread.countDocuments(filter),
  ]);
  return { data: threads, meta: { ...query, total } };
}

router.get(
  "/topics",
  asyncRoute(async (request, response) => {
    await ensureDefaultTopics();
    const topics = await ForumTopic.find({ active: true }).sort({ position: 1, title: 1 }).lean();
    const counts = await ForumThread.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { university: new Types.ObjectId(request.auth!.universityId), topic: { $in: topics.map((topic) => topic._id) }, status: { $in: ["open", "locked"] } } },
      { $group: { _id: "$topic", count: { $sum: 1 } } },
    ]);
    const countByTopic = new Map(counts.map((item) => [item._id.toString(), item.count]));
    const data = topics.map((topic) => ({ ...topic, threadCount: countByTopic.get(topic._id.toString()) || 0 }));
    response.json({ data });
  }),
);

router.get(
  "/topics/:slug/threads",
  asyncRoute(async (request, response) => {
    const query = discussionPage.parse(request.query);
    const topic = await findTopic(String(request.params.slug));
    response.json(await readDiscussions(request.auth!.universityId, [topic._id], query));
  }),
);

router.get("/threads", asyncRoute(async (request, response) => {
  const query = discussionPage.parse(request.query);
  await ensureDefaultTopics();
  const topics = await ForumTopic.find({ active: true }).distinct("_id");
  response.json(await readDiscussions(request.auth!.universityId, topics, query));
}));

router.post(
  "/topics/:slug/threads",
  postLimiter,
  asyncRoute(async (request, response) => {
    const input = z.object({
      title: z.string().trim().min(5).max(120),
      body: z.string().trim().min(10).max(3000),
    }).parse(request.body);
    assertNoContactDetails(`${input.title}\n${input.body}`);
    const topic = await findTopic(String(request.params.slug));
    const thread = await ForumThread.create({
      university: request.auth!.universityId,
      topic: topic._id,
      author: request.auth!.userId,
      title: input.title,
      body: input.body,
      lastActivityAt: new Date(),
    });
    const populated = await ForumThread.findById(thread._id).populate("author", "fullName role").lean();
    response.status(201).json({ data: populated });
  }),
);

router.get(
  "/threads/:threadId",
  asyncRoute(async (request, response) => {
    if (!Types.ObjectId.isValid(String(request.params.threadId))) throw new AppError(404, "Forum discussion not found.", "FORUM_THREAD_NOT_FOUND");
    const query = z.object({
      page: z.coerce.number().int().positive().max(500).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).parse(request.query);
    const threadId = String(request.params.threadId);
    const thread = await ForumThread.findOne({ _id: threadId, university: request.auth!.universityId, status: { $in: ["open", "locked"] as const } })
      .populate("author", "fullName role")
      .populate("topic", "slug title kind")
      .lean();
    if (!thread) throw new AppError(404, "Forum discussion not found.", "FORUM_THREAD_NOT_FOUND");
    const replyFilter = { thread: thread._id, status: "visible" as const };
    const [replies, total] = await Promise.all([
      ForumReply.find(replyFilter).populate("author", "fullName role").sort({ createdAt: 1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
      ForumReply.countDocuments(replyFilter),
    ]);
    response.json({ data: { thread, replies }, meta: { page: query.page, limit: query.limit, total } });
  }),
);

router.post(
  "/threads/:threadId/replies",
  postLimiter,
  asyncRoute(async (request, response) => {
    const threadId = String(request.params.threadId);
    if (!Types.ObjectId.isValid(threadId)) throw new AppError(404, "Forum discussion not found.", "FORUM_THREAD_NOT_FOUND");
    const input = z.object({ body: z.string().trim().min(1).max(2000) }).parse(request.body);
    assertNoContactDetails(input.body);
    const thread = await ForumThread.findOne({ _id: threadId, university: request.auth!.universityId, status: "open" as const }).select("author topic").lean();
    if (!thread) throw new AppError(409, "This discussion is closed or unavailable.", "FORUM_THREAD_CLOSED");
    const reply = await ForumReply.create({ thread: thread._id, author: request.auth!.userId, body: input.body });
    const updatedThread = await ForumThread.updateOne({ _id: thread._id, status: "open" as const }, { $inc: { replyCount: 1 }, $set: { lastActivityAt: reply.createdAt } });
    if (updatedThread.matchedCount !== 1) {
      await ForumReply.updateOne({ _id: reply._id }, { status: "hidden" });
      throw new AppError(409, "This discussion was closed before your reply was saved.", "FORUM_THREAD_CLOSED");
    }
    if (thread.author.toString() !== request.auth!.userId) {
      await Notification.updateOne(
        { user: thread.author, dedupeKey: `forum:${reply.id}:${thread.author}` },
        { $setOnInsert: {
          user: thread.author,
          kind: "forum",
          title: "New reply in your discussion",
          message: "A student replied to a topic you started.",
          actionPath: `/forum/${thread._id}`,
          dedupeKey: `forum:${reply.id}:${thread.author}`,
        } },
        { upsert: true },
      );
    }
    const populated = await ForumReply.findById(reply._id).populate("author", "fullName role").lean();
    response.status(201).json({ data: populated });
  }),
);

router.post(
  "/threads/:threadId/flags",
  postLimiter,
  asyncRoute(async (request, response) => {
    const threadId = String(request.params.threadId);
    if (!Types.ObjectId.isValid(threadId)) throw new AppError(404, "Forum discussion not found.", "FORUM_THREAD_NOT_FOUND");
    const input = z.object({
      reason: z.enum(["spam", "harassment", "personal_information", "unsafe", "other"]),
      details: z.string().trim().max(500).optional(),
    }).parse(request.body);
    const thread = await ForumThread.exists({ _id: threadId, university: request.auth!.universityId, status: { $in: ["open", "locked"] as const } });
    if (!thread) throw new AppError(404, "Forum discussion not found.", "FORUM_THREAD_NOT_FOUND");
    try {
      const flag = await ForumFlag.create({ university: request.auth!.universityId, targetType: "thread", targetId: threadId, reporter: request.auth!.userId, ...input });
      response.status(201).json({ data: { id: flag.id, status: flag.status } });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        throw new AppError(409, "You have already reported this discussion.", "FORUM_REPORT_EXISTS");
      }
      throw error;
    }
  }),
);

router.post(
  "/replies/:replyId/flags",
  postLimiter,
  asyncRoute(async (request, response) => {
    const replyId = String(request.params.replyId);
    if (!Types.ObjectId.isValid(replyId)) throw new AppError(404, "Forum reply not found.", "FORUM_REPLY_NOT_FOUND");
    const input = z.object({
      reason: z.enum(["spam", "harassment", "personal_information", "unsafe", "other"]),
      details: z.string().trim().max(500).optional(),
    }).parse(request.body);
    const reply = await ForumReply.findOne({ _id: replyId, status: "visible" as const }).select("thread");
    if (!reply || !await ForumThread.exists({ _id: reply.thread, university: request.auth!.universityId })) throw new AppError(404, "Forum reply not found.", "FORUM_REPLY_NOT_FOUND");
    try {
      const flag = await ForumFlag.create({ university: request.auth!.universityId, targetType: "reply", targetId: replyId, reporter: request.auth!.userId, ...input });
      response.status(201).json({ data: { id: flag.id, status: flag.status } });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        throw new AppError(409, "You have already reported this reply.", "FORUM_REPORT_EXISTS");
      }
      throw error;
    }
  }),
);

export default router;
