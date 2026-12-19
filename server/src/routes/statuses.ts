import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/statuses.js";

const router = Router();

router.use(requireAuth);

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

router.get("/", actions.listStatuses);
router.post("/", statusPostLimiter, actions.createStatus);
router.get("/:id/photo", actions.getPhoto);
router.get("/:id", actions.getStatus);
router.put("/:id/reaction", statusReactionLimiter, actions.updateReaction);
router.post("/:id/flags", statusReactionLimiter, actions.flagStatus);
router.delete("/:id", actions.deleteStatus);

export default router;
