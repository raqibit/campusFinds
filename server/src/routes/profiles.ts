import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { profileImageMaxBytes } from "../config/profile-options.js";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/profiles.js";

const router = Router();

const followLimiter = rateLimit({
  windowMs: 60_000,
  limit: 45,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "FOLLOW_RATE_LIMITED", message: "Wait a moment before updating more follows." } },
});

router.use(requireAuth);
router.get("/", actions.listProfiles);
router.get("/me", actions.getMyProfile);
router.patch(
  "/me",
  rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false }),
  multer({ storage: multer.memoryStorage(), limits: { fileSize: profileImageMaxBytes, files: 2, fields: 11, fieldSize: 16_384 } })
  .fields([{ name: "photo", maxCount: 1 }, { name: "banner", maxCount: 1 }]),
  actions.updateProfile,
);

router.get("/:id/banner", actions.getBanner);
router.put("/:id/follow", followLimiter, actions.follow);
router.delete("/:id/follow", followLimiter, actions.unfollow);
router.get("/:id", actions.getProfile);

export default router;
