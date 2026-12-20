import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/claims.js";

const router = Router();

router.use(requireAuth);
router.post("/", actions.submitClaim);
router.get("/my", actions.listMyClaims);
router.get("/match/:matchId", actions.getClaimForMatch);
router.get("/:claimId", actions.getClaim);

export default router;
