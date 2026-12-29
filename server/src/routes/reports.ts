import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/reports.js";

const router = Router();

const reportWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "REPORT_RATE_LIMITED", message: "Too many report changes. Please try again later." } },
});

const descriptionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 8,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "AI_RATE_LIMITED", message: "Please write your own description or try again later." } },
});

router.get("/", actions.listReports);
router.post("/check-duplicates", requireAuth, rateLimit({
  windowMs: 60_000, limit: 30, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
}), actions.checkDuplicates);
router.post("/assist-description", requireAuth, descriptionLimiter, actions.assistDescription);
router.post("/assist-photo", requireAuth, descriptionLimiter, actions.assistPhoto);
router.post("/", requireAuth, reportWriteLimiter, actions.createReport);
router.get("/mine", requireAuth, actions.listMyReports);
router.get("/:reportId/ownership", requireAuth, actions.getOwnership);
router.get("/:reportId/manage", requireAuth, actions.getManagedReport);
router.get("/:reportId", actions.getReport);
router.patch("/:reportId", requireAuth, reportWriteLimiter, actions.updateReport);
router.post("/:reportId/rematch", requireAuth, reportWriteLimiter, actions.rematchReport);
router.post("/:reportId/resolve", requireAuth, reportWriteLimiter, actions.resolveReport);
router.post("/:reportId/restore", requireAuth, reportWriteLimiter, actions.restoreReport);
router.delete("/:reportId/permanent", requireAuth, reportWriteLimiter, actions.deletePermanently);
router.delete("/:reportId", requireAuth, reportWriteLimiter, actions.trashReport);

export default router;
