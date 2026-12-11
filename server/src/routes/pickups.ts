import { createHmac, randomInt } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth, requireSecurityStaff } from "../middleware/auth.js";
import { AuditEvent } from "../models/audit-event.js";
import { Claim } from "../models/claim.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { finalizeDeskPickup } from "../services/handover-completion.js";

const router = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const activeStatuses = ["open", "matched", "claimed"] as const;
const issueLimit = rateLimit({ windowMs: 60_000, limit: 10, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: { code: "PICKUP_RATE_LIMIT", message: "Wait a minute before requesting another pickup code." } } });
const maxAttempts = 5;
const codeValidity = 10 * 60_000;

router.use(requireAuth, (_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

router.get("/staff", requireSecurityStaff, asyncRoute(async (request, response) => {
  const { q, stage, page } = z.object({
    q: z.string().trim().max(120).default(""),
    stage: z.enum(["held", "intake", "collected"]).default("held"),
    page: z.coerce.number().int().min(1).max(500).default(1),
  }).parse(request.query);
  const limit = 12;
  const term = q && new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const query = {
    university: request.auth!.universityId, type: "found" as const, isSample: { $ne: true }, trashedAt: null,
    ...(stage === "intake" ? { status: { $in: activeStatuses }, pickupDesk: null, handoverClaim: null } :
      { pickupDesk: { $ne: null }, status: stage === "collected" ? "returned" as const : { $ne: "returned" as const } }),
    ...(term && { $or: [{ title: term }, { "location.label": term }, { "pickupDesk.location": term },
      ...(objectId.safeParse(q).success ? [{ _id: q }] : [])] }),
  };
  const [rows, total] = await Promise.all([
    Report.find(query).select("title category status createdAt happenedAt location +pickupDesk")
      .sort(stage === "intake" ? { createdAt: -1, _id: -1 } : { "pickupDesk.receivedAt": -1, _id: -1 })
      .skip((page - 1) * limit).limit(limit).lean(),
    Report.countDocuments(query),
  ]);
  const handovers = await Handover.find({ foundReport: { $in: rows.map(row => row._id) }, pickupHours: { $ne: null } })
    .select("foundReport auditCode completedAt").lean();
  const byReport = new Map(handovers.map(handover => [String(handover.foundReport), handover]));
  response.json({ data: rows.map(row => {
    const handover = byReport.get(String(row._id));
    return { id: row._id, title: row.title, category: row.category, reportedAt: row.createdAt, reportedLocation: row.location?.label,
      pickupDesk: row.pickupDesk, handover: handover && { id: handover._id, reference: handover.auditCode, completedAt: handover.completedAt } };
  }), meta: { total, limit, page } });
}));

router.post("/:reportId/intake", requireSecurityStaff, asyncRoute(async (request, response) => {
  const id = objectId.parse(request.params.reportId);
  const details = z.object({ location: z.string().trim().min(3).max(150), hours: z.string().trim().min(3).max(150) }).strict().parse(request.body);
  const { universityId, userId } = request.auth!;
  const scope = { _id: id, university: universityId, type: "found" as const, trashedAt: null, isSample: { $ne: true } };
  const projection = "+pickupDesk +pickupReceivedBy";
  const received = await Report.findOneAndUpdate({ ...scope, status: { $in: activeStatuses }, handoverClaim: null, pickupDesk: null },
    { $set: { pickupDesk: { ...details, receivedAt: new Date() }, pickupReceivedBy: userId } }, { returnDocument: "after" }).select(projection).lean();
  const report = received ?? await Report.findOne(scope).select(projection).lean();
  if (!report) throw new AppError(404, "Found report could not be located.", "REPORT_NOT_FOUND");
  if (!report.pickupDesk || report.pickupDesk.location !== details.location || report.pickupDesk.hours !== details.hours) {
    throw new AppError(409, "This item already has a desk or is unavailable for intake.", "PICKUP_INTAKE_UNAVAILABLE");
  }
  const dedupeKey = `pickup.received:${id}`;
  await AuditEvent.updateOne({ dedupeKey }, { $setOnInsert: { dedupeKey, university: universityId, actor: report.pickupReceivedBy ?? userId,
    action: "pickup.received", targetType: "report", targetId: String(report._id), metadata: { location: details.location, receivedAt: report.pickupDesk.receivedAt } } }, { upsert: true });
  response.status(received ? 201 : 200).json({ data: report.pickupDesk });
}));

async function scopedPickup(id: string, university: string, claimant?: string) {
  const handover = await Handover.findOne({ _id: id, pickupHours: { $ne: null } })
    .select("claim completedAt +pickupCodeHash +pickupCodeExpiresAt").lean();
  const claim = handover && await Claim.findOne({ _id: handover.claim, status: "approved", ...(claimant && { claimant }) }).select("match").lean();
  const match = claim && await Match.exists({ _id: claim.match, university, status: "approved" });
  if (!handover || !match) throw new AppError(404, "Desk pickup could not be found.", "PICKUP_NOT_FOUND");
  return handover;
}

function hashPickupCode(id: string, code: string) {
  return createHmac("sha256", env.JWT_SECRET).update(`campusfind/pickup/v1:${id}:${code}`).digest("hex");
}

router.post("/:handoverId/code", issueLimit, asyncRoute(async (request, response) => {
  const id = objectId.parse(request.params.handoverId).toLowerCase();
  const { universityId, userId } = request.auth!;
  await scopedPickup(id, universityId, userId);
  const code = String(randomInt(100_000_000)).padStart(8, "0");
  const expiresAt = new Date(Date.now() + codeValidity);
  const issued = await Handover.updateOne({ _id: id, completedAt: null }, { $set: {
    pickupCodeHash: hashPickupCode(id, code), pickupCodeExpiresAt: expiresAt, pickupAttempts: 0,
  } });
  if (!issued.matchedCount) throw new AppError(409, "This item has already been collected.", "PICKUP_COMPLETED");
  response.json({ data: { code, expiresAt } });
}));

router.post("/:handoverId/collect", requireSecurityStaff, asyncRoute(async (request, response) => {
  const id = objectId.parse(request.params.handoverId).toLowerCase();
  const { code } = z.object({ code: z.string().trim().regex(/^\d{8}$/) }).strict().parse(request.body);
  const { universityId, userId } = request.auth!;
  const handover = await scopedPickup(id, universityId);
  if (handover.completedAt) throw new AppError(409, "This item has already been collected.", "PICKUP_COMPLETED");
  const now = new Date();
  const token = { _id: id, completedAt: null, pickupCodeHash: handover.pickupCodeHash, pickupCodeExpiresAt: { $gt: now }, pickupAttempts: { $lt: maxAttempts } };
  if (!handover.pickupCodeHash || !handover.pickupCodeExpiresAt || handover.pickupCodeExpiresAt <= now) {
    throw new AppError(409, "Ask the owner to generate a current pickup code.", "PICKUP_CODE_REQUIRED");
  }
  if (hashPickupCode(id, code) !== handover.pickupCodeHash) {
    const attempt = await Handover.findOneAndUpdate(token, { $inc: { pickupAttempts: 1 } }, { returnDocument: "after" }).select("+pickupAttempts").lean();
    if (!attempt || (attempt.pickupAttempts ?? 0) >= maxAttempts) {
      throw new AppError(409, "Ask the owner to generate a new pickup code and try again.", "PICKUP_CODE_LOCKED");
    }
    throw new AppError(422, "The pickup code is incorrect.", "PICKUP_CODE_INCORRECT");
  }
  const collected = await Handover.updateOne(token, {
    $set: { completedAt: now, pickupCollectedBy: userId, pickupFinalizationPending: true },
    $unset: { pickupCodeHash: 1, pickupCodeExpiresAt: 1, pickupAttempts: 1 },
  });
  if (!collected.modifiedCount) throw new AppError(409, "This code is no longer valid. Refresh the pickup record.", "PICKUP_CODE_CHANGED");
  try { await finalizeDeskPickup(handover._id); }
  catch { console.warn("Desk pickup finalization will retry."); }
  response.json({ data: { completedAt: now } });
}));

export default router;
