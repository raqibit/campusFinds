import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/matches.js";

const router = Router();

router.use(requireAuth);
router.post("/compare", actions.compareReports);
router.get("/my", actions.listMyMatches);
router.get("/:matchId", actions.getMatch);
router.post("/:matchId/dismiss", actions.dismissMatch);

export default router;
