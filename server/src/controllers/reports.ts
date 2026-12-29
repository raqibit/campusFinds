import { duplicateReports } from "../services/duplicate-reports.js";
import { interactiveQueryMs } from "../config/database-policy.js";
import { recoverySummaries } from "../services/recovery-summary.js";
import { publicDescriptionInput, suggestDescription, photoDescriptionInput, suggestFromPhoto } from "../services/report-assistance.js";
import { reportPageTotal } from "../services/report-search.js";
import { browseReports } from "../services/report-browse.js";
import { publicReport, reportFieldsForDisplay } from "../presenters/report.js";
import { checkEvent, checkPhotoKinds, createReportSchema, duplicateCheckSchema, ownReportQuerySchema, reportEditSchema, reportQuerySchema } from "../validation/reports.js";
import { legacyPhotos, validateReportMedia } from "../services/report-media.js";
import { publicReportFilter } from "../services/report-visibility.js";
import { Belonging } from "../models/belonging.js";
import { canManageBelongings } from "../services/belongings-access.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { Types } from "mongoose";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Report } from "../models/report.js";
import { Match } from "../models/match.js";
import { MatchingJob } from "../models/matching-job.js";
import { Claim } from "../models/claim.js";
import { Notification } from "../models/notification.js";
import { activeCampusId } from "../services/campus-workspace.js";
import { deletePrivateObject, publicReportImageUrl } from "../services/object-storage.js";
import { enqueueMatchingJob } from "../services/matching-queue.js";

const editableStatuses = ["open", "matched"] as const;

async function findActiveReportClaim(reportId: Types.ObjectId, universityId: string) {
  const matchIds = await Match.find({ university: universityId, $or: [{ lostReport: reportId }, { foundReport: reportId }] }).distinct("_id");
  return Claim.exists({ match: { $in: matchIds }, status: { $in: ["pending", "more_evidence", "approved"] } });
}

export const assistDescription = asyncRoute(async (request, response) => {
  const facts = publicDescriptionInput.parse(request.body);
  response.set("Cache-Control", "no-store").json({ data: await suggestDescription(facts) });
});

export const assistPhoto = asyncRoute(async (request, response) => {
  const input = photoDescriptionInput.parse(request.body);
  response.set("Cache-Control", "no-store").json({ data: await suggestFromPhoto(input) });
});

export const listReports = asyncRoute(async (request, response) => {
  const { items, meta } = await browseReports(reportQuerySchema.parse(request.query));
  const summary = await recoverySummaries(items);
  response.json({ data: items.map(item => ({ ...publicReport(item), recoverySummary: summary.get(String(item._id)) })), meta });
});

export const createReport = asyncRoute(async (request, response) => {
  const input = createReportSchema.parse(request.body);
  const { imageKeys: submittedImageKeys, consentImageAnalysis, submissionId, belongingId, ...reportFields } = input;
  const { universityId, userId } = request.auth!;
  // The built-in unique _id index arbitrates simultaneous retries, even on a standalone database.
  const recordId = submissionId ? new Types.ObjectId(createHash("sha256")
    .update(["campusfind/report/v1", universityId, userId, submissionId].join(":")).digest().subarray(0, 12)) : new Types.ObjectId();
  const scope = { _id: recordId, reporter: userId, university: universityId, privateClaimFor: null };
  const finish = async (replayed: boolean) => {
    const report = await Report.findOne({ ...scope, trashedAt: null }).select(reportFieldsForDisplay).lean();
    if (!report) throw new AppError(409, "This report has been removed.", "REPORT_REMOVED");
    // Repair a partial submission only while this report is still eligible.
    if (report.status === "open" || report.status === "matched") {
      await MatchingJob.updateOne({ report: recordId }, { $setOnInsert: { report: recordId, revision: 1 } }, { upsert: true });
    }
    response.status(replayed ? 200 : 201).json({ data: publicReport(report),
      meta: { matchesCreated: 0, replayed, ...(replayed ? {} : { matchingStatus: "queued" }) } });
  };
  if (submissionId && await Report.exists(scope)) return finish(true);
  if (belongingId && (input.type !== "lost" || !canManageBelongings(request.auth!.membership) ||
      !await Belonging.exists({ _id: belongingId, owner: userId, university: universityId }))) {
    throw new AppError(404, "This belonging is unavailable.", "BELONGING_NOT_FOUND");
  }
  const imageKeys = submittedImageKeys || [];
  checkEvent(input.type, input.happenedAt, input.location);
  checkPhotoKinds(input.photoKinds, imageKeys.length);
  await validateReportMedia(imageKeys, userId);
  const imageUrls = imageKeys.map(publicReportImageUrl);
  try {
    await Report.create({ ...reportFields, ...scope, belonging: belongingId, campusNoticePending: true, imageUrls, imageKeys, matchingConsentAt: consentImageAnalysis ? new Date() : null });
  } catch (issue) {
    if (submissionId && issue instanceof Error && "code" in issue && issue.code === 11000 && await Report.exists(scope)) return finish(true);
    throw issue;
  }
  return finish(false);
});

export const checkDuplicates = asyncRoute(async (request, response) => {
  const input = duplicateCheckSchema.parse(request.body);
  response.json({ data: await duplicateReports(request.auth!, input) });
});

export const listMyReports = asyncRoute(async (request, response) => {
  const query = ownReportQuerySchema.parse(request.query);
  const filter = {
    university: request.auth!.universityId,
    reporter: request.auth!.userId,
    privateClaimFor: null,
    trashedAt: query.trash === "true" ? { $ne: null } : null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.active === "true" ? { status: { $in: editableStatuses } } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.type ? { type: query.type } : {}),
  };
  const items = await Report.find(filter).maxTimeMS(interactiveQueryMs)
    .select(reportFieldsForDisplay + " +moderationHistory +moderationState")
    .sort({ createdAt: -1, _id: -1 })
    .skip((query.page - 1) * query.limit)
    .limit(query.limit)
    .lean();
  const total = await reportPageTotal(query.page, query.limit, items.length, () => Report.countDocuments(filter).maxTimeMS(interactiveQueryMs).exec());
  response.json({ data: items.map(({ moderationHistory, moderationState, ...item }) => {
    const decision = moderationHistory?.slice().reverse().find(event => ["reject", "restore", "dismiss"].includes(event.action));
    return { ...publicReport(item), appealPending: moderationState === "appealed",
      ...(decision ? { moderationDecision: { action: decision.action, at: decision.at, reason: decision.reason } } : {}) };
  }), meta: { page: query.page, limit: query.limit, total } });
});

export const getOwnership = asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const mine = Types.ObjectId.isValid(String(request.params.reportId)) && await Report.exists({ _id: request.params.reportId, privateClaimFor: null, university: universityId, reporter: userId, trashedAt: null });
  response.json({ data: Boolean(mine) });
});

export const getManagedReport = asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const report = await Report.findOne({ _id: request.params.reportId, privateClaimFor: null, university: universityId, reporter: userId, trashedAt: null })
    .select("type title category publicDescription attributes location happenedAt timeWindow imageUrls photoKinds status +privateDetails +imageKeys +matchingConsentAt +editRevision").lean();
  if (!report) throw new AppError(404, "Report not found in your account.", "REPORT_NOT_FOUND");
  const stored = (report.imageKeys || []).map((key) => ({ key, url: publicReportImageUrl(key) }));
  const legacy = legacyPhotos(report.imageUrls, report.imageKeys);
  const editable = (report.status === "open" || report.status === "matched") && !await findActiveReportClaim(report._id, universityId);
  response.set("Cache-Control", "private, no-store");
  response.json({ data: {
    id: report._id,
    type: report.type,
    title: report.title,
    category: report.category,
    publicDescription: report.publicDescription,
    ...(report.attributes ? { attributes: report.attributes } : {}),
    ...(report.type === "found" ? { privateDetails: report.privateDetails } : {}),
    location: report.location,
    happenedAt: report.happenedAt,
    timeWindow: report.timeWindow,
    photos: [...stored, ...legacy.map((url) => ({ url }))].map((item, index) => ({ ...item, kind: report.photoKinds?.[index] ?? "actual" })),
    consentImageAnalysis: Boolean(report.matchingConsentAt),
    revision: report.editRevision ?? 0,
    editable,
  } });
});

export const getReport = asyncRoute(async (request, response) => {
  const campusId = await activeCampusId();
  const report = await Report.findOne({
    _id: request.params.reportId,
    ...publicReportFilter(campusId),
  })
    .select(reportFieldsForDisplay)
    .populate("reporter", "verified")
    .lean();
  if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
  const summary = await recoverySummaries([report]);
  response.json({ data: { ...publicReport(report), recoverySummary: summary.get(String(report._id)) } });
});

export const updateReport = asyncRoute(async (request, response) => {
  const { revision, retainedPhotoUrls, imageKeys, photoKinds, consentImageAnalysis, ...fields } = reportEditSchema.parse(request.body);
  const report = await Report.findOne({ _id: request.params.reportId, privateClaimFor: null, university: request.auth!.universityId })
    .select("+editRevision +imageKeys +matchingConsentAt");
  if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
  if (report.reporter.toString() !== request.auth!.userId && request.auth!.role !== "admin") {
    throw new AppError(403, "You cannot edit this report.", "FORBIDDEN");
  }
  const currentRevision = report.editRevision ?? 0;
  if (revision !== undefined && revision !== currentRevision) {
    throw new AppError(409, "This report changed. Reopen the editor before saving your changes.", "REPORT_EDIT_CONFLICT");
  }
  if ((report.status !== "open" && report.status !== "matched") || await findActiveReportClaim(report._id, request.auth!.universityId)) {
    throw new AppError(409, "Reports can be edited while open and before an ownership claim starts.", "REPORT_EDIT_LOCKED");
  }
  const previousImageKeys = report.imageKeys || [];
  const legacyPhotoUrls = legacyPhotos(report.imageUrls, previousImageKeys);
  const remainingLegacy = retainedPhotoUrls ?? (imageKeys === undefined ? legacyPhotoUrls : []);
  if ((imageKeys !== undefined || retainedPhotoUrls !== undefined) && (new Set(remainingLegacy).size !== remainingLegacy.length
    || remainingLegacy.some((url) => !legacyPhotoUrls.includes(url))
    || (imageKeys?.length ?? previousImageKeys.length) + remainingLegacy.length > 3)) {
    throw new AppError(422, "Keep up to three photos that belong to this report.", "INVALID_REPORT_MEDIA");
  }
  if (report.type !== "found") delete fields.privateDetails;
  Object.assign(report, fields);
  checkEvent(report.type, report.happenedAt, report.location);
  const photosChanged = imageKeys !== undefined || retainedPhotoUrls !== undefined || photoKinds !== undefined;
  if (consentImageAnalysis !== undefined) {
    report.matchingConsentAt = consentImageAnalysis ? new Date() : null;
  }
  if (photosChanged) {
    const chosenImageKeys = imageKeys ?? previousImageKeys;
    checkPhotoKinds(photoKinds, chosenImageKeys.length + remainingLegacy.length);
    await validateReportMedia(chosenImageKeys.filter(key => !previousImageKeys.includes(key)), request.auth!.userId);
    report.imageUrls = [...chosenImageKeys.map(publicReportImageUrl), ...remainingLegacy];
    const previousPhotos = [...previousImageKeys, ...legacyPhotoUrls];
    report.photoKinds = photoKinds ?? [...chosenImageKeys, ...remainingLegacy].map(id =>
      report.photoKinds?.[previousPhotos.indexOf(id)] ?? "actual");
    report.imageKeys = chosenImageKeys;
  }

  // Hidden vectors are intentionally absent from this query. Invalidate them in
  // the same conditional write as the edit, even when no value was loaded.
  const clear: Record<string, 1> = {};
  if (photosChanged || consentImageAnalysis !== undefined || Object.keys(fields).length) clear.localFeatures = 1;
  if (photosChanged || consentImageAnalysis !== undefined) clear.photoFingerprints = 1;
  if (photosChanged || consentImageAnalysis === false) {
    clear.imageEmbedding = clear.imageEmbeddingModel = 1;
    clear.imageDescriptorEmbedding = clear.imageDescriptorEmbeddingModel = 1;
    clear.imageAnalysis = clear.imageAnalysisModel = 1;
  }
  if (fields.title !== undefined || fields.publicDescription !== undefined ||
    fields.attributes !== undefined || fields.category !== undefined) {
    clear.textEmbedding = clear.textEmbeddingModel = clear.textEmbeddingSourceHash = 1;
  }
  if (await findActiveReportClaim(report._id, request.auth!.universityId)) {
    throw new AppError(409, "An ownership claim started while this report was being edited.", "REPORT_EDIT_LOCKED");
  }
  report.editRevision = currentRevision + 1;
  const expectedRevision = currentRevision === 0
    ? { $or: [{ editRevision: 0 }, { editRevision: { $exists: false } }] }
    : { editRevision: currentRevision };
  const changes = report.$getChanges();
  if (Object.keys(clear).length) changes.$unset = { ...changes.$unset, ...clear };
  const saved = await Report.updateOne({
    _id: report._id,
    university: request.auth!.universityId,
    reporter: report.reporter,
    status: { $in: editableStatuses },
    ...expectedRevision,
  }, changes, { runValidators: true });
  if (!saved.matchedCount) throw new AppError(409, "This report changed before your edit could be saved.", "REPORT_EDIT_CONFLICT");
  await enqueueMatchingJob(report.id);
  const safeReport = await Report.findOne({ _id: report._id, university: request.auth!.universityId, trashedAt: null })
    .select(reportFieldsForDisplay)
    .populate("reporter", "verified")
    .lean();
  response.status(202).json({ data: safeReport ? publicReport(safeReport) : null, meta: { matchingStatus: "queued" } });
});

export const rematchReport = asyncRoute(async (request, response) => {
  const reportId = String(request.params.reportId);
  const report = await Report.findOne({ _id: reportId, privateClaimFor: null, university: request.auth!.universityId, trashedAt: null }).lean();
  if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
  if (report.isSample) throw new AppError(409, "Sample reports don’t participate in matching.", "SAMPLE_REPORT");
  if (report.reporter.toString() !== request.auth!.userId && request.auth!.role !== "admin") {
    throw new AppError(403, "You cannot rematch this report.", "FORBIDDEN");
  }
  await enqueueMatchingJob(reportId);
  response.status(202).json({ data: { queued: true } });
});

export const resolveReport = asyncRoute(async (request, response) => {
  const { reason } = z.object({ reason: z.literal("self_recovered").optional() }).parse(request.body ?? {});
  const report = await Report.findOne({ _id: request.params.reportId, privateClaimFor: null, university: request.auth!.universityId, trashedAt: null });
  if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
  if (report.reporter.toString() !== request.auth!.userId && request.auth!.role !== "admin") {
    throw new AppError(403, "You cannot resolve this report.", "FORBIDDEN");
  }
  if (reason && (report.type !== "lost" || String(report.reporter) !== request.auth!.userId)) {
    throw new AppError(403, "Only the owner can record finding their lost item.", "SELF_RECOVERY_FORBIDDEN");
  }
  const replay = report.status === "archived" && reason === "self_recovered" && report.resolution === reason;
  if (!replay && ["returned", "archived", "rejected"].includes(report.status)) {
    throw new AppError(409, "This report is already closed.", "REPORT_ALREADY_CLOSED");
  }
  if (!replay) {
    const activeClaim = await findActiveReportClaim(report._id, request.auth!.universityId);
    if (activeClaim) throw new AppError(409, "This report has an active claim and cannot be resolved yet.", "REPORT_HAS_ACTIVE_CLAIM");
    const closed = await Report.updateOne({ _id: report._id, status: report.status, updatedAt: report.updatedAt, handoverClaim: null, pickupDesk: null }, {
      $set: { status: "archived", ...(reason && { resolution: reason }) },
    });
    if (!closed.modifiedCount) throw new AppError(409, "This report changed. Refresh its status.", "REPORT_CHANGED");
  }
  const related = { university: request.auth!.universityId, $or: [{ lostReport: report._id }, { foundReport: report._id }] };
  await Match.updateMany(
    { ...related, status: { $in: ["suggested", "reviewing"] } },
    { $set: { status: "rejected" } },
  );
  const closedMatches = await Match.find({ ...related, status: "rejected" }).distinct("_id");
  await Notification.deleteMany({ kind: "match", readAt: null, actionPath: { $in: closedMatches.map(id => `/matches/${id}`) } });
  response.json({ data: { id: report.id, status: "archived", ...(reason && { resolution: reason }) } });
});

export const restoreReport = asyncRoute(async (request, response) => {
  const scope = { _id: request.params.reportId, privateClaimFor: null, university: request.auth!.universityId, reporter: request.auth!.userId };
  const report = await Report.findOne(scope).select("+trashedAt +restoreStatus").orFail(() => new AppError(404, "Report not found.", "REPORT_NOT_FOUND"));
  const status = report.trashedAt ? report.restoreStatus ?? "open" : report.status;
  if (report.trashedAt) {
    const restored = await Report.updateOne({ ...scope, trashedAt: report.trashedAt, status: "archived", "moderationHistory.0": { $exists: false } }, {
      $set: { status }, $unset: { trashedAt: 1, restoreStatus: 1 }, $inc: { editRevision: 1 },
    });
    if (!restored.modifiedCount) throw new AppError(409, "The report changed. Refresh your reports.", "REPORT_CHANGED");
  }
  if (status === "open" || status === "matched") await enqueueMatchingJob(report.id);
  response.status(204).end();
});

export const deletePermanently = asyncRoute(async (request, response) => {
  const removed = await Report.findOneAndDelete({ _id: request.params.reportId, privateClaimFor: null, university: request.auth!.universityId,
    reporter: request.auth!.userId, status: "archived", trashedAt: { $ne: null }, "moderationHistory.0": { $exists: false } }).select("+imageKeys");
  if (!removed) throw new AppError(404, "Report not found in your trash.", "REPORT_NOT_FOUND");
  // Unreferenced photos that fail to delete here are retried by storage cleanup.
  await Promise.allSettled([MatchingJob.deleteOne({ report: removed._id }), ...(removed.imageKeys || []).map(async key => {
    if (!await Report.exists({ imageKeys: key })) await deletePrivateObject(key);
  })]);
  response.status(204).end();
});

export const trashReport = asyncRoute(async (request, response) => {
  const report = await Report.findOne({ _id: request.params.reportId, privateClaimFor: null, university: request.auth!.universityId }).select("+trashedAt +editRevision");
  if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
  if (report.reporter.toString() !== request.auth!.userId && request.auth!.role !== "admin") {
    throw new AppError(403, "You cannot delete this report.", "FORBIDDEN");
  }
  if (report.trashedAt) { response.status(204).end(); return; }
  if (await Report.exists({ _id: report._id, "moderationHistory.0": { $exists: true } }) || !["open", "matched", "archived"].includes(report.status)) {
    throw new AppError(409, "Reports with an active recovery workflow cannot be deleted.", "REPORT_DELETE_NOT_ALLOWED");
  }
  const matchIds = await Match.find({ university: request.auth!.universityId, $or: [{ lostReport: report._id }, { foundReport: report._id }] }).distinct("_id");
  const claimExists = await Claim.exists({ match: { $in: matchIds } });
  if (claimExists) throw new AppError(409, "Reports with claim records cannot be deleted.", "REPORT_DELETE_NOT_ALLOWED");
  const moved = await Report.updateOne({ _id: report._id, status: report.status, updatedAt: report.updatedAt, trashedAt: null, handoverClaim: null, pickupDesk: null,
    $expr: { $eq: [{ $ifNull: ["$editRevision", 0] }, report.editRevision ?? 0] },
    "moderationHistory.0": { $exists: false } }, {
    $set: { status: "archived", trashedAt: new Date(), restoreStatus: report.status === "archived" ? "archived" : "open" },
    $unset: { campusNoticePending: 1, campusNoticeCursor: 1 }, $inc: { editRevision: 1 },
  });
  if (!moved.modifiedCount) throw new AppError(409, "The report changed. Refresh your reports.", "REPORT_CHANGED");
  await Match.deleteMany({ _id: { $in: matchIds }, university: request.auth!.universityId });
  await Notification.deleteMany({ $or: [{ kind: "match", actionPath: { $in: matchIds.map(id => "/matches/" + id) } }, { kind: "found", actionPath: "/reports/" + report.id }] });
  response.status(204).end();
});
