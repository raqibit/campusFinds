import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/study-groups.js";

const router = Router();

router.use(requireAuth, (_request, response, next) => { response.set("Cache-Control", "private, no-store"); next(); });

const writes = rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: { message: "Wait a moment before updating more study groups." } } });

router.get("/", actions.listGroups);
router.post("/", writes, actions.createGroup);
router.get("/:id", actions.getGroup);
router.put("/:id/membership", writes, actions.updateMembership);
router.patch("/:id", writes, actions.updateGroup);

export default router;
