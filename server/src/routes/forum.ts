import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/forum.js";

const router = Router();

router.use(requireAuth);

const postLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "FORUM_RATE_LIMITED", message: "Please wait before posting again." } },
});

router.get("/topics", actions.listTopics);
router.get("/topics/:slug/threads", actions.listTopicThreads);
router.get("/threads", actions.listThreads);
router.post("/topics/:slug/threads", postLimiter, actions.createThread);
router.get("/threads/:threadId", actions.getThread);
router.post("/threads/:threadId/replies", postLimiter, actions.replyToThread);
router.post("/threads/:threadId/flags", postLimiter, actions.flagThread);
router.post("/replies/:replyId/flags", postLimiter, actions.flagReply);

export default router;
