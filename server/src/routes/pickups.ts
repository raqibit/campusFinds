import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth, requireSecurityStaff } from "../middleware/auth.js";
import * as actions from "../controllers/pickups.js";

const router = Router();

const issueLimit = rateLimit({ windowMs: 60_000, limit: 10, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: { code: "PICKUP_RATE_LIMIT", message: "Wait a minute before requesting another pickup code." } } });

router.use(requireAuth);
router.get("/staff", requireSecurityStaff, actions.listPickups);
router.post("/:reportId/intake", requireSecurityStaff, actions.recordIntake);
router.post("/:handoverId/code", issueLimit, actions.issueCode);
router.post("/:handoverId/collect", requireSecurityStaff, actions.collect);

export default router;
