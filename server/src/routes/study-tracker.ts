import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/study-tracker.js";

const router = Router();

router.use(requireAuth, (_request, response, next) => { response.set("Cache-Control", "private, no-store"); next(); });

const writes = rateLimit({ windowMs: 60_000, limit: 45, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: { message: "Wait a moment before logging another session." } } });

router.get("/", actions.getProgress);
router.patch("/goal", writes, actions.updateGoal);
router.post("/sessions", writes, actions.addSession);
router.delete("/sessions/:id", writes, actions.deleteSession);

export default router;
