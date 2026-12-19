import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { accessDenied } from "../services/staff-access.js";
import { reviewEnabled } from "../services/student-review.js";
import * as actions from "../controllers/student-review.js";

const router = Router();

router.use((request, _response, next) => {
  const role = request.auth?.staff?.role;
  if (!reviewEnabled() || (role !== "owner" && role !== "admin")) return next(accessDenied());
  next();
});

router.use(rateLimit({
  windowMs: 60_000, limit: 30, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "STUDENT_RATE_LIMITED", message: "Wait a minute before opening another account." } },
}));

router.post("/search", actions.findStudents);
router.post("/:id/suspend", actions.suspendStudent);
router.post("/:id/decision", actions.decideReview);

export default router;
