import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { canManageBelongings } from "../services/belongings-access.js";
import * as actions from "../controllers/belongings.js";

const router = Router();

const tagLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false });

router.use((_request, _response, next) => {
  if (!env.FEATURE_BELONGINGS) return next(actions.missing());
  next();
});

router.use(requireAuth, (request, _response, next) => {
  if (!canManageBelongings(request.auth!.membership)) {
    return next(new AppError(403, "Verified student access is required.", "STUDENT_REQUIRED"));
  }
  next();
});

router.get("/", actions.listBelongings);
router.post("/", actions.registerBelonging);
router.put("/:id", actions.updateBelonging);
router.post("/:id/recovered", actions.markRecovered);
router.delete("/:id", actions.removeBelonging);
router.get("/:id/file", actions.getAttachment);
router.post("/:id/tag", actions.issueTag);
router.delete("/:id/tag", actions.revokeTag);

export const recoveryTags = Router();

recoveryTags.use(tagLimiter);
recoveryTags.get("/:tag", actions.getTag);
recoveryTags.post("/:tag/notify", actions.notifyOwner);

export default router;
