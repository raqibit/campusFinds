import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { restrictionReasons } from "../config/student-review.js";
import { asyncRoute } from "../lib/errors.js";
import { accessDenied } from "../services/staff-access.js";
import { students, suspend, resolveReview, reviewEnabled } from "../services/student-review.js";

const router = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i).transform(value => value.toLowerCase());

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

// Keep identifiers out of URL histories, access logs and analytics.
router.post("/search", asyncRoute(async (req, res) => {
  const input = z.object({
    query: z.string().trim().min(4).max(254).optional(),
    appeals: z.boolean().default(false),
    page: z.number().int().min(1).max(500).default(1),
  }).strict().parse(req.body);
  res.json({ data: await students(req.auth!, input.query, input.appeals, input.page) });
}));

router.post("/:id/suspend", asyncRoute(async (req, res) => {
  const input = z.object({
    reason: z.enum(Object.keys(restrictionReasons) as (keyof typeof restrictionReasons)[]),
    days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14)]),
  }).strict().parse(req.body);
  res.json({ data: await suspend(req.auth!, objectId.parse(req.params.id), input.reason, input.days) });
}));

router.post("/:id/decision", asyncRoute(async (req, res) => {
  const input = z.object({ reviewId: objectId, decision: z.enum(["restore", "uphold"]) }).strict().parse(req.body);
  res.json({ data: await resolveReview(req.auth!, objectId.parse(req.params.id), input.reviewId, input.decision) });
}));

export default router;
