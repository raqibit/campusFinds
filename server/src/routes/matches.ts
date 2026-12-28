import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/matches.js";

const router = Router();

router.use(requireAuth);
router.post("/compare", actions.compareReports);
router.post("/direct-claim", rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, keyGenerator: request => request.auth!.userId, standardHeaders: "draft-8", legacyHeaders: false }), actions.startDirectClaim);
router.get("/my", actions.listMyMatches);
router.get("/:matchId", actions.getMatch);
router.post("/:matchId/dismiss", actions.dismissMatch);

export default router;
