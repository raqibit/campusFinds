import { Router } from "express";
import { requireAdmin, requireAuth, requireSecurityStaff } from "../middleware/auth.js";
import * as actions from "../controllers/admin.js";

const router = Router();

router.use(requireAuth);
router.get("/match-quality", requireAdmin, actions.getMatchQuality);
router.get("/overview", requireAdmin, actions.getOverview);
router.get("/handover-agenda", requireSecurityStaff, actions.getHandoverAgenda);
router.get("/audit", requireAdmin, actions.listAuditEvents);
router.get("/forum-flags", requireAdmin, actions.listForumFlags);
router.patch("/forum-flags/:flagId", requireAdmin, actions.reviewForumFlag);
router.get("/claims", requireSecurityStaff, actions.listClaims);
router.get("/claims/:claimId/evidence/:index", requireSecurityStaff, actions.getClaimEvidence);
router.patch("/claims/:claimId", requireSecurityStaff, actions.reviewClaim);

export default router;
