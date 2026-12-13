import { env } from "../config/env.js";
import { Router } from "express";
import { interpretReportSearch } from "../services/report-search.js";
import { publicReportFilter } from "../services/report-visibility.js";
import { Belonging } from "../models/belonging.js";
import { canManageBelongings } from "../services/belongings-access.js";
import { createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { Types } from "mongoose";
import { findCampusLandmark } from "../config/campus-landmarks.js";
import { reportCategories } from "../config/report-options.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Report } from "../models/report.js";
import { Match } from "../models/match.js";
import { MatchingJob } from "../models/matching-job.js";
import { Claim } from "../models/claim.js";
import { Notification } from "../models/notification.js";
import { University } from "../models/university.js";
import { deletePrivateObject, getObjectMetadata, publicReportImageUrl } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";
import { enqueueMatchingJob } from "../services/matching-queue.js";

const workspaceLandmark = (name: string) => env.CAMPUS_SHORT_NAME === "UI" ? findCampusLandmark(name) : undefined;
const router = Router();
const category = z.enum(reportCategories);
const reportWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "REPORT_RATE_LIMITED", message: "Too many report changes. Please try again later." } },
});

const reportSchema = z.object({
  type: z.enum(["lost", "found"]),
  title: z.string().trim().min(3).max(100),
  category,
  publicDescription: z.string().trim().min(10).max(1000),
  privateDetails: z.string().trim().max(1000).optional(),
  attributes: z
    .object({
      colour: z.string().trim().max(50).optional(),
      brand: z.string().trim().max(80).optional(),
      model: z.string().trim().max(80).optional(),
    })
    .optional(),
  location: z.object({
    label: z.string().trim().min(2).max(150).transform((label) => workspaceLandmark(label)?.name ?? label),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    unknown: z.boolean().optional(),
    noticedAt: z.string().trim().min(2).max(150).transform((label) => workspaceLandmark(label)?.name ?? label).optional(),
  }).transform(place => place.unknown ? { label: "Location unknown", unknown: true, noticedAt: place.noticedAt } : place),
  happenedAt: z.coerce.date().nullable(),
  timeWindow: z.enum(["morning", "afternoon", "evening", "night"]).nullable().optional(),
  photoKinds: z.array(z.enum(["actual", "reference"])).max(3).optional(),
  imageKeys: z.array(z.string().trim().min(1).max(500)).max(3)
    .refine((keys) => new Set(keys).size === keys.length, "Each report photo must be unique.")
    .optional(),
  consentImageAnalysis: z.boolean().optional(),
});

function checkEvent(type: string, date: Date | null | undefined, location: { unknown?: boolean | null; noticedAt?: string | null } | null | undefined) {
  if (type === "found" && (!date || location?.unknown || location?.noticedAt)) {
    throw new AppError(422, "A found report needs its discovery date and location.", "INVALID_FOUND_EVENT");
  }
}

function checkPhotoKinds(kinds: string[] | undefined, count: number) {
  if (kinds && kinds.length !== count) {
    throw new AppError(422, "Choose actual or reference for each report photo.", "INVALID_PHOTO_KINDS");
  }
}

const editableStatuses = ["open", "matched"] as const;
const reportEditSchema = reportSchema.partial().omit({ type: true }).extend({
  revision: z.number().int().nonnegative().optional(),
  retainedPhotoUrls: z.array(z.string().min(1).max(2000)).max(3).optional(),
});

async function findActiveReportClaim(reportId: Types.ObjectId, universityId: string) {
  const matchIds = await Match.find({ university: universityId, $or: [{ lostReport: reportId }, { foundReport: reportId }] }).distinct("_id");
  return Claim.exists({ match: { $in: matchIds }, status: { $in: ["pending", "more_evidence", "approved"] } });
}

function legacyPhotos(urls?: string[] | null, keys?: string[] | null) {
  if (!Array.isArray(urls)) return [];
  const stored = Array.isArray(keys) ? keys : [];
  return urls.filter(url => typeof url === "string" && !stored.some(key => url.endsWith("?key=" + encodeURIComponent(key))));
}

const reportFieldsForDisplay = "university reporter type title category publicDescription attributes location happenedAt timeWindow status resolution imageUrls photoKinds createdAt updatedAt isSample +imageKeys";

function publicReport(report: Record<string, unknown>) {
  const reporter = report.reporter;
  const safeReporter = reporter && typeof reporter === "object"
    ? { verified: Boolean((reporter as { verified?: boolean }).verified) }
    : undefined;
  const { reporter: _privateReporter, imageKeys, ...publicFields } = report;
  void _privateReporter;
  if (Array.isArray(imageKeys) && imageKeys.length) {
    const keys = imageKeys.filter((key): key is string => typeof key === "string" && isSafeUploadKey(key, "report-media"));
    const urls = Array.isArray(report.imageUrls) ? report.imageUrls : [];
    publicFields.imageUrls = [...keys.map(publicReportImageUrl), ...legacyPhotos(urls, keys)];
  }
  const location = report.location as { label?: string; latitude?: number; longitude?: number } | undefined;
  if (!location) return { ...publicFields, ...(safeReporter ? { reporter: safeReporter } : {}) };
  const rounded = {
    ...location,
    ...(location.latitude !== undefined ? { latitude: Math.round(location.latitude * 1000) / 1000 } : {}),
    ...(location.longitude !== undefined ? { longitude: Math.round(location.longitude * 1000) / 1000 } : {}),
  };
  return { ...publicFields, ...(safeReporter ? { reporter: safeReporter } : {}), location: rounded };
}

router.get(
  "/",
  asyncRoute(async (request, response) => {
    const querySchema = z.object({
      q: z.string().trim().max(100).optional(),
      type: z.enum(["lost", "found"]).optional(),
      category: category.optional(),
      landmark: z.string().trim().min(1).max(150).optional(),
      status: z.enum(["open", "matched", "claimed", "returned"]).optional(),
      from: z.iso.date().optional(),
      until: z.iso.date().optional(),
      page: z.coerce.number().int().positive().max(500).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(18),
    });
    const query = querySchema.parse(request.query);
    const university = await University.findOne({ shortName: env.CAMPUS_SHORT_NAME, active: true }).select("_id").lean();
    if (!university) throw new AppError(503, "This campus workspace is unavailable.", "CAMPUS_UNAVAILABLE");
    const filter: Record<string, unknown> = publicReportFilter(university._id);
    const search = interpretReportSearch(query.q ?? "", env.CAMPUS_SHORT_NAME === "UI", query.landmark);
    if (query.type || search.type) filter.type = query.type || search.type;
    if (query.category) filter.category = query.category;
    if (query.from && query.until && query.from > query.until) throw new AppError(422, "Choose an end date on or after the start date.", "INVALID_DATE_RANGE");
    if (query.status) filter.status = query.status;
    if (query.from || query.until) filter.happenedAt = {
      ...(query.from && { $gte: new Date(query.from) }),
      ...(query.until && { $lt: new Date(Date.parse(query.until) + 86400000) }),
    };
    const place = search.place;
    if (place) {
      const labels = { $in: [place.name, ...place.aliases].map((name) => new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i")) };
      filter.$or = [{ "location.label": labels }, { "location.noticedAt": labels }];
    } else if (query.landmark) {
      filter.$or = [{ "location.label": query.landmark }, { "location.noticedAt": query.landmark }];
    }
    if (search.text) {
      filter.$text = { $search: search.text };
    }

    const [items, total] = await Promise.all([
      Report.find(filter)
        .select(reportFieldsForDisplay)
        .populate("reporter", "verified")
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Report.countDocuments(filter),
    ]);
    response.json({ data: items.map((item) => publicReport(item as unknown as Record<string, unknown>)), meta: { page: query.page, limit: query.limit, total } });
  }),
);

router.post(
  "/",
  requireAuth,
  reportWriteLimiter,
  asyncRoute(async (request, response) => {
    const input = reportSchema.extend({
      submissionId: z.string().regex(/^[0-9a-f]{32}$/).optional(),
      belongingId: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
    }).parse(request.body);
    const { imageKeys: submittedImageKeys, consentImageAnalysis, submissionId, belongingId, ...reportFields } = input;
    const { universityId, userId } = request.auth!;
    // The built-in unique _id index arbitrates simultaneous retries, even on a standalone database.
    const recordId = submissionId ? new Types.ObjectId(createHash("sha256")
      .update(["campusfind/report/v1", universityId, userId, submissionId].join(":")).digest().subarray(0, 12)) : new Types.ObjectId();
    const scope = { _id: recordId, reporter: userId, university: universityId };
    const finish = async (replayed: boolean) => {
      // Repair a partially completed submission without restarting a running or completed match job.
      await MatchingJob.updateOne({ report: recordId }, { $setOnInsert: { report: recordId, revision: 1 } }, { upsert: true });
      const report = await Report.findOne({ ...scope, trashedAt: null }).select(reportFieldsForDisplay).lean();
      if (!report) throw new AppError(409, "This report has been removed.", "REPORT_REMOVED");
      response.status(replayed ? 200 : 201).json({ data: publicReport(report as unknown as Record<string, unknown>),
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
    const mediaMetadata = await Promise.all(imageKeys.map(async (key) => {
      if (!isSafeUploadKey(key, "report-media", request.auth!.userId)) {
        throw new AppError(403, "This photo upload does not belong to your account.", "REPORT_MEDIA_FORBIDDEN");
      }
      return getObjectMetadata(key);
    }));
    if (mediaMetadata.some((metadata) =>
      !metadata.contentType?.startsWith("image/") || !metadata.contentLength || metadata.contentLength > maxUploadBytes,
    )) {
      throw new AppError(422, "One or more report images are invalid or too large.", "INVALID_REPORT_MEDIA");
    }
    const imageUrls = imageKeys.map(publicReportImageUrl);
    try {
      await Report.create({ ...reportFields, ...scope, belonging: belongingId, campusNoticePending: true, imageUrls, imageKeys, matchingConsentAt: consentImageAnalysis ? new Date() : null });
    } catch (issue) {
      if (submissionId && issue instanceof Error && "code" in issue && issue.code === 11000 && await Report.exists(scope)) return finish(true);
      throw issue;
    }
    return finish(false);
  }),
);

router.get(
  "/mine",
  requireAuth,
  asyncRoute(async (request, response) => {
    const query = z.object({
      status: z.enum(["open", "matched", "claimed", "returned", "archived", "rejected"]).optional(),
      category: category.optional(),
      type: z.enum(["lost", "found"]).optional(),
      trash: z.enum(["true", "false"]).optional(),
      active: z.enum(["true", "false"]).optional(),
      page: z.coerce.number().int().positive().max(500).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(25),
    }).parse(request.query);
    const filter = {
      university: request.auth!.universityId,
      reporter: request.auth!.userId,
      trashedAt: query.trash === "true" ? { $ne: null } : null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.active === "true" ? { status: { $in: editableStatuses } } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.type ? { type: query.type } : {}),
    };
    const [items, total] = await Promise.all([
      Report.find(filter)
        .select(reportFieldsForDisplay + " +moderationHistory +moderationState")
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Report.countDocuments(filter),
    ]);
    response.json({ data: items.map(({ moderationHistory, moderationState, ...item }) => {
      const decision = moderationHistory?.slice().reverse().find(event => ["reject", "restore", "dismiss"].includes(event.action));
      return { ...publicReport(item), appealPending: moderationState === "appealed",
        ...(decision ? { moderationDecision: { action: decision.action, at: decision.at, reason: decision.reason } } : {}) };
    }), meta: { page: query.page, limit: query.limit, total } });
  }),
);

router.get("/:reportId/ownership", requireAuth, asyncRoute(async (request, response) => {
  const { userId, universityId } = request.auth!;
  const mine = Types.ObjectId.isValid(String(request.params.reportId)) && await Report.exists({ _id: request.params.reportId, university: universityId, reporter: userId, trashedAt: null });
  response.json({ data: Boolean(mine) });
}));

router.get(
  "/:reportId/manage",
  requireAuth,
  asyncRoute(async (request, response) => {
    const { userId, universityId } = request.auth!;
    const report = await Report.findOne({ _id: request.params.reportId, university: universityId, reporter: userId, trashedAt: null })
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
  }),
);

router.get(
  "/:reportId",
  asyncRoute(async (request, response) => {
    const university = await University.findOne({ shortName: env.CAMPUS_SHORT_NAME, active: true }).select("_id").lean();
    if (!university) throw new AppError(503, "This campus workspace is unavailable.", "CAMPUS_UNAVAILABLE");
    const report = await Report.findOne({
      _id: request.params.reportId,
      ...publicReportFilter(university._id),
    })
      .select(reportFieldsForDisplay)
      .populate("reporter", "verified")
      .lean();
    if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
    response.json({ data: publicReport(report as unknown as Record<string, unknown>) });
  }),
);

router.patch(
  "/:reportId",
  requireAuth,
  reportWriteLimiter,
  asyncRoute(async (request, response) => {
    const { revision, retainedPhotoUrls, imageKeys, photoKinds, consentImageAnalysis, ...fields } = reportEditSchema.parse(request.body);
    const report = await Report.findOne({ _id: request.params.reportId, university: request.auth!.universityId })
      .select("+localFeatures +photoFingerprints +editRevision +imageKeys +matchingConsentAt +imageEmbedding +imageDescriptorEmbedding +imageDescriptorEmbeddingModel +imageAnalysis +imageAnalysisModel +textEmbedding +textEmbeddingSourceHash");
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
    if (consentImageAnalysis !== undefined) {
      report.matchingConsentAt = consentImageAnalysis ? new Date() : null;
      if (!consentImageAnalysis) {
        report.imageEmbedding = undefined;
        report.imageDescriptorEmbedding = undefined;
        report.imageDescriptorEmbeddingModel = null;
        report.imageAnalysis = undefined;
        report.imageAnalysisModel = null;
      }
    }
    if (imageKeys !== undefined || retainedPhotoUrls !== undefined || photoKinds !== undefined) {
      const chosenImageKeys = imageKeys ?? previousImageKeys;
      checkPhotoKinds(photoKinds, chosenImageKeys.length + remainingLegacy.length);
      const mediaMetadata = await Promise.all(chosenImageKeys.filter((key) => !previousImageKeys.includes(key)).map(async (key) => {
        if (!isSafeUploadKey(key, "report-media", request.auth!.userId)) {
          throw new AppError(403, "This photo upload does not belong to your account.", "REPORT_MEDIA_FORBIDDEN");
        }
        return getObjectMetadata(key);
      }));
      if (mediaMetadata.some((metadata) =>
        !metadata.contentType?.startsWith("image/") || !metadata.contentLength || metadata.contentLength > maxUploadBytes,
      )) {
        throw new AppError(422, "One or more report images are invalid or too large.", "INVALID_REPORT_MEDIA");
      }
      report.imageUrls = [...chosenImageKeys.map(publicReportImageUrl), ...remainingLegacy];
      const previousPhotos = [...previousImageKeys, ...legacyPhotoUrls];
      report.photoKinds = photoKinds ?? [...chosenImageKeys, ...remainingLegacy].map(id =>
        report.photoKinds?.[previousPhotos.indexOf(id)] ?? "actual");
      report.imageKeys = chosenImageKeys;
      report.imageEmbedding = undefined;
      report.imageDescriptorEmbedding = undefined;
      report.imageDescriptorEmbeddingModel = null;
      report.imageAnalysis = undefined;
      report.imageAnalysisModel = null;
    }
    if (consentImageAnalysis !== undefined || imageKeys !== undefined || photoKinds !== undefined || retainedPhotoUrls !== undefined || Object.keys(fields).length) report.set("localFeatures", undefined);
    if (consentImageAnalysis !== undefined || imageKeys !== undefined || photoKinds !== undefined || retainedPhotoUrls !== undefined) report.set("photoFingerprints", undefined);
    const textChanged = fields.title !== undefined || fields.publicDescription !== undefined || fields.attributes !== undefined || fields.category !== undefined;
    if (textChanged) {
      report.textEmbedding = undefined;
      report.textEmbeddingModel = null;
      report.textEmbeddingSourceHash = null;
    }
    if (await findActiveReportClaim(report._id, request.auth!.universityId)) {
      throw new AppError(409, "An ownership claim started while this report was being edited.", "REPORT_EDIT_LOCKED");
    }
    report.editRevision = currentRevision + 1;
    const expectedRevision = currentRevision === 0
      ? { $or: [{ editRevision: 0 }, { editRevision: { $exists: false } }] }
      : { editRevision: currentRevision };
    const saved = await Report.updateOne({
      _id: report._id,
      university: request.auth!.universityId,
      reporter: report.reporter,
      status: { $in: editableStatuses },
      ...expectedRevision,
    }, report.$getChanges(), { runValidators: true });
    if (!saved.matchedCount) throw new AppError(409, "This report changed before your edit could be saved.", "REPORT_EDIT_CONFLICT");
    await enqueueMatchingJob(report.id);
    const safeReport = await Report.findById(report.id)
      .select(reportFieldsForDisplay)
      .populate("reporter", "verified")
      .lean();
    response.status(202).json({ data: safeReport ? publicReport(safeReport as unknown as Record<string, unknown>) : null, meta: { matchingStatus: "queued" } });
  }),
);

router.post(
  "/:reportId/rematch",
  requireAuth,
  reportWriteLimiter,
  asyncRoute(async (request, response) => {
    const reportId = String(request.params.reportId);
    const report = await Report.findOne({ _id: reportId, university: request.auth!.universityId, trashedAt: null }).lean();
    if (!report) throw new AppError(404, "Report not found.", "REPORT_NOT_FOUND");
    if (report.isSample) throw new AppError(409, "Sample reports don’t participate in matching.", "SAMPLE_REPORT");
    if (report.reporter.toString() !== request.auth!.userId && request.auth!.role !== "admin") {
      throw new AppError(403, "You cannot rematch this report.", "FORBIDDEN");
    }
    await enqueueMatchingJob(reportId);
    response.status(202).json({ data: { queued: true } });
  }),
);

router.post(
  "/:reportId/resolve",
  requireAuth,
  reportWriteLimiter,
  asyncRoute(async (request, response) => {
    const { reason } = z.object({ reason: z.literal("self_recovered").optional() }).parse(request.body ?? {});
    const report = await Report.findOne({ _id: request.params.reportId, university: request.auth!.universityId, trashedAt: null });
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
  }),
);

router.post("/:reportId/restore", requireAuth, reportWriteLimiter, asyncRoute(async (request, response) => {
  const scope = { _id: request.params.reportId, university: request.auth!.universityId, reporter: request.auth!.userId };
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
}));

router.delete("/:reportId/permanent", requireAuth, reportWriteLimiter, asyncRoute(async (request, response) => {
  const removed = await Report.findOneAndDelete({ _id: request.params.reportId, university: request.auth!.universityId,
    reporter: request.auth!.userId, status: "archived", trashedAt: { $ne: null }, "moderationHistory.0": { $exists: false } }).select("+imageKeys");
  if (!removed) throw new AppError(404, "Report not found in your trash.", "REPORT_NOT_FOUND");
  // Unreferenced photos that fail to delete here are retried by storage cleanup.
  await Promise.allSettled([MatchingJob.deleteOne({ report: removed._id }), ...(removed.imageKeys || []).map(async key => {
    if (!await Report.exists({ imageKeys: key })) await deletePrivateObject(key);
  })]);
  response.status(204).end();
}));

router.delete(
  "/:reportId",
  requireAuth,
  reportWriteLimiter,
  asyncRoute(async (request, response) => {
    const report = await Report.findOne({ _id: request.params.reportId, university: request.auth!.universityId }).select("+trashedAt +editRevision");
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
  }),
);

export default router;
