import { z } from "zod";
import { restrictionReasons } from "../config/student-review.js";
import { asyncRoute } from "../lib/errors.js";
import { students, suspend, resolveReview } from "../services/student-review.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i).transform(value => value.toLowerCase());

// Keep identifiers out of URL histories, access logs and analytics.
export const findStudents = asyncRoute(async (req, res) => {
  const input = z.object({
    query: z.string().trim().min(4).max(254).optional(),
    appeals: z.boolean().default(false),
    page: z.number().int().min(1).max(500).default(1),
  }).strict().parse(req.body);
  res.json({ data: await students(req.auth!, input.query, input.appeals, input.page) });
});

export const suspendStudent = asyncRoute(async (req, res) => {
  const input = z.object({
    reason: z.enum(Object.keys(restrictionReasons) as (keyof typeof restrictionReasons)[]),
    days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14)]),
  }).strict().parse(req.body);
  res.json({ data: await suspend(req.auth!, objectId.parse(req.params.id), input.reason, input.days) });
});

export const decideReview = asyncRoute(async (req, res) => {
  const input = z.object({ reviewId: objectId, decision: z.enum(["restore", "uphold"]) }).strict().parse(req.body);
  res.json({ data: await resolveReview(req.auth!, objectId.parse(req.params.id), input.reviewId, input.decision) });
});
