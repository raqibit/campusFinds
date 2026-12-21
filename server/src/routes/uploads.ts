import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { requireAuth } from "../middleware/auth.js";
import { maxUploadBytes } from "../services/storage-keys.js";
import { recordDelivery } from "../services/delivery-metrics.js";
import * as actions from "../controllers/uploads.js";

const router = Router();

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "UPLOAD_RATE_LIMITED", message: "Too many uploads. Please try again later." } },
});

const publicMediaLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "MEDIA_RATE_LIMITED", message: "Too many image requests. Please try again shortly." } },
});

router.get("/public", publicMediaLimiter, actions.openPublicImage);
router.use(requireAuth);
router.post(
  "/",
  uploadLimiter,
  (_request, response, next) => {
    response.once("close", () => {
      const success = response.writableFinished && response.statusCode >= 200 && response.statusCode < 300;
      void recordDelivery(success ? "uploadSucceeded" : "uploadFailed");
    });
    next();
  },
  multer({ storage: multer.memoryStorage(), limits: { fileSize: maxUploadBytes, files: 1, fields: 1, fieldSize: 8192, parts: 2 } }).single("file"),
  actions.uploadFile,
);

router.post("/release", uploadLimiter, actions.releaseFile);

export default router;
