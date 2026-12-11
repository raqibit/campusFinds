import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Claim } from "../models/claim.js";
import { AuditEvent } from "../models/audit-event.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Report } from "../models/report.js";
import { completeHandover } from "../services/handover-completion.js";

const router = Router();
router.use(requireAuth);

router.get(
  "/my",
  asyncRoute(async (request, response) => {
    const query = z.object({
      day: z.iso.date().optional(),
      page: z.coerce.number().int().positive().max(500).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(25),
    }).parse(request.query);
    const reportIds = await Report.find({ reporter: request.auth!.userId, university: request.auth!.universityId }).distinct("_id");
    const matchIds = await Match.find({
      university: request.auth!.universityId,
      $or: [{ lostReport: { $in: reportIds } }, { foundReport: { $in: reportIds } }],
    }).distinct("_id");
    const claimIds = await Claim.find({ match: { $in: matchIds }, status: "approved" }).distinct("_id");
    const start = query.day ? new Date(query.day + "T00:00:00+01:00") : null;
    const filter = { claim: { $in: claimIds }, ...(start && {
      pickupHours: null, scheduledFor: { $gte: start, $lt: new Date(start.getTime() + 86400000) },
    }) };
    const [handovers, total] = await Promise.all([Handover.find(filter)
      .populate({
        path: "claim",
        select: "claimant match status",
        populate: [
          { path: "claimant", select: "fullName" },
          {
            path: "match",
            select: "lostReport foundReport",
            populate: [
              { path: "lostReport", select: "title category location reporter" },
              { path: "foundReport", select: "title category location reporter" },
            ],
          },
        ],
      })
      .sort({ scheduledFor: 1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(), Handover.countDocuments(filter)]);
    response.json({ data: handovers, meta: { page: query.page, limit: query.limit, total } });
  }),
);

router.get(
  "/:handoverId",
  asyncRoute(async (request, response) => {
    if (!Types.ObjectId.isValid(String(request.params.handoverId))) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    const handover = await Handover.findById(request.params.handoverId).select("claim").lean();
    if (!handover) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    const claim = await Claim.findOne({ _id: handover.claim, status: "approved" }).select("claimant match").lean();
    if (!claim) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    const match = await Match.findOne({ _id: claim.match, university: request.auth!.universityId }).select("lostReport foundReport").lean();
    if (!match) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    const [lostReport, foundReport] = await Promise.all([
      Report.findOne({ _id: match.lostReport, university: request.auth!.universityId }).select("reporter").lean(),
      Report.findOne({ _id: match.foundReport, university: request.auth!.universityId }).select("reporter").lean(),
    ]);
    const participants = new Set([claim.claimant.toString(), lostReport?.reporter.toString(), foundReport?.reporter.toString()]);
    if (!lostReport || !foundReport || !participants.has(request.auth!.userId)) {
      throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    }
    const result = await Handover.findById(request.params.handoverId)
      .populate({
        path: "claim",
        select: "claimant match status",
        populate: [
          { path: "claimant", select: "fullName" },
          {
            path: "match",
            select: "lostReport foundReport",
            populate: [
              { path: "lostReport", select: "title category location reporter" },
              { path: "foundReport", select: "title category location reporter" },
            ],
          },
        ],
      })
      .lean();
    if (!result) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    response.json({ data: result });
  }),
);

router.patch(
  "/:handoverId/confirm",
  asyncRoute(async (request, response) => {
    const input = z.object({ party: z.enum(["finder", "owner"]) }).parse(request.body);
    const handover = await Handover.findById(request.params.handoverId);
    if (!handover) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");

    const claim = await Claim.findById(handover.claim).select("claimant match status");
    if (!claim || claim.status !== "approved") throw new AppError(409, "Only an approved claim can be confirmed.", "CLAIM_NOT_APPROVED");
    const match = await Match.findOne({ _id: claim.match, university: request.auth!.universityId }).select("lostReport foundReport");
    if (!match) throw new AppError(404, "Handover not found in your university.", "HANDOVER_NOT_FOUND");
    const [lostReport, foundReport] = await Promise.all([
      Report.findOne({ _id: match.lostReport, university: request.auth!.universityId }).select("reporter"),
      Report.findOne({ _id: match.foundReport, university: request.auth!.universityId }).select("reporter"),
    ]);
    if (!lostReport || !foundReport) throw new AppError(404, "The reports for this handover could not be found.", "REPORTS_NOT_FOUND");

    const expectedUser = input.party === "owner" ? claim.claimant.toString() : foundReport.reporter.toString();
    if (request.auth!.userId !== expectedUser) {
      throw new AppError(403, "Only the actual item owner or finder can provide this confirmation.", "HANDOVER_PARTICIPANT_REQUIRED");
    }
    if (handover.pickupHours) throw new AppError(409, "Campus staff confirm collection at the pickup desk.", "DESK_PICKUP_REQUIRED");

    const confirmationField = input.party === "finder" ? "finderConfirmedAt" : "ownerConfirmedAt";
    const confirmationTime = new Date();
    const updatedHandover = await Handover.findOneAndUpdate(
      { _id: handover._id, completedAt: null, pickupHours: null, [confirmationField]: null },
      { $set: { [confirmationField]: confirmationTime } },
      { returnDocument: "after" },
    );
    const currentHandover = updatedHandover || await Handover.findById(handover._id).select("completedAt finderConfirmedAt ownerConfirmedAt");
    if (!currentHandover) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    const partyConfirmation = input.party === "finder" ? currentHandover.finderConfirmedAt : currentHandover.ownerConfirmedAt;
    if (!partyConfirmation) {
      if (currentHandover.completedAt) throw new AppError(409, "This handover has already been completed.", "HANDOVER_COMPLETED");
      throw new AppError(409, `The ${input.party} has already confirmed.`, "ALREADY_CONFIRMED");
    }

    const completedHandover = await Handover.findOneAndUpdate(
      {
        _id: handover._id,
        finderConfirmedAt: { $ne: null },
        ownerConfirmedAt: { $ne: null },
        completedAt: null,
      },
      { $set: { completedAt: new Date() } },
      { returnDocument: "after" },
    );
    const finalHandover = completedHandover || await Handover.findById(handover._id);
    if (!finalHandover) throw new AppError(404, "Handover not found.", "HANDOVER_NOT_FOUND");
    const completedNow = Boolean(completedHandover);
    const auditDedupeKey = `handover:${finalHandover.id}:${input.party}_confirmed`;
    await AuditEvent.updateOne(
      { dedupeKey: auditDedupeKey },
      { $setOnInsert: {
        university: request.auth!.universityId,
        actor: request.auth!.userId,
        action: `handover.${input.party}_confirmed`,
        targetType: "handover",
        targetId: finalHandover.id,
        dedupeKey: auditDedupeKey,
        metadata: { completed: Boolean(finalHandover.completedAt) },
        ipAddress: request.ip,
      } },
      { upsert: true },
    );

    if (finalHandover.completedAt) {
      await completeHandover({ id: finalHandover.id, university: request.auth!.universityId, match,
        completedAt: finalHandover.completedAt, recipients: [claim.claimant, foundReport.reporter] });
    }
    response.json({ data: { id: finalHandover.id, finderConfirmedAt: finalHandover.finderConfirmedAt, ownerConfirmedAt: finalHandover.ownerConfirmedAt, completedAt: finalHandover.completedAt, replayed: !updatedHandover && !completedNow } });
  }),
);

export default router;
