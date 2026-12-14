import { randomBytes } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.js";
import { reportCategories } from "../config/report-options.js";
import { AppError, asyncRoute } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Belonging } from "../models/belonging.js";
import { Notification } from "../models/notification.js";
import { Report } from "../models/report.js";
import { User } from "../models/user.js";
import { createDownloadUrl, getObjectMetadata } from "../services/object-storage.js";
import { canManageBelongings } from "../services/belongings-access.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";

const router = Router();
const idSchema = z.string().regex(/^[a-f0-9]{24}$/i);
const tagSchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const tagLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false });
const text = (limit: number) => z.string().trim().max(limit).default("");
const inputs = z.object({
  title: z.string().trim().min(2).max(80),
  category: z.enum(reportCategories),
  brand: text(60),
  model: text(60),
  colour: text(40),
  distinguishingFeatures: text(500),
  serialNumber: text(100),
  photoKey: z.string().max(500).nullable().optional(),
  proofKey: z.string().max(500).nullable().optional(),
}).strict();

async function checkMedia(data: z.infer<typeof inputs>, owner: string) {
  for (const [key, purpose] of [[data.photoKey, "belonging-photo"], [data.proofKey, "belonging-proof"]] as const) {
    if (!key) continue;
    if (!isSafeUploadKey(key, purpose, owner)) throw new AppError(400, "Choose a file uploaded for this belonging.", "INVALID_BELONGING_MEDIA");
    const metadata = await getObjectMetadata(key);
    if (!metadata.contentLength || metadata.contentLength > maxUploadBytes) throw new AppError(400, "The attachment is unavailable.", "INVALID_BELONGING_MEDIA");
  }
}

function owned(request: import("express").Request) {
  return { owner: request.auth!.userId, university: request.auth!.universityId };
}

function belongsToOwner(request: import("express").Request) {
  return { ...owned(request), _id: idSchema.parse(request.params.id) };
}

const missing = () => new AppError(404, "This belonging is unavailable.", "BELONGING_NOT_FOUND");
const tagUnavailable = () => new AppError(404, "This recovery tag is unavailable.", "RECOVERY_TAG_UNAVAILABLE");

router.use((_request, _response, next) => {
  if (!env.FEATURE_BELONGINGS) return next(missing());
  next();
});

router.use(requireAuth, (request, _response, next) => {
  if (!canManageBelongings(request.auth!.membership)) {
    return next(new AppError(403, "Verified student access is required.", "STUDENT_REQUIRED"));
  }
  next();
});

router.get("/", asyncRoute(async (request, response) => {
  const scope = owned(request);
  const records = await Belonging.find(scope)
    .select("title category brand model colour distinguishingFeatures serialNumber photoKey proofKey recoveredAt createdAt updatedAt +tag")
    .sort({ createdAt: -1 }).limit(30).lean();
  const reports = await Report.find({ university: scope.university, reporter: scope.owner, type: "lost", belonging: { $in: records.map(record => record._id) } })
    .select("+belonging title status createdAt").sort({ createdAt: -1 }).limit(150).lean();
  const data = records.map(({ photoKey, proofKey, tag, ...record }) => ({
    ...record,
    hasPhoto: Boolean(photoKey),
    hasProof: Boolean(proofKey),
    ...(env.FEATURE_RECOVERY_TAGS && tag && { tag }),
    history: reports.filter(report => String(report.belonging) === String(record._id))
      .map(report => ({ id: String(report._id), title: report.title, status: report.status, createdAt: report.createdAt })),
  }));
  response.json({ data });
}));

router.post("/", asyncRoute(async (request, response) => {
  const data = inputs.parse(request.body);
  const scope = owned(request);
  if (await Belonging.countDocuments(scope) >= 30) throw new AppError(409, "You can save up to 30 belongings.", "BELONGINGS_LIMIT");
  await checkMedia(data, scope.owner);
  const record = await Belonging.create({ ...data, ...scope });
  response.status(201).json({ data: { id: record.id } });
}));

router.put("/:id", asyncRoute(async (request, response) => {
  const data = inputs.parse(request.body);
  const scope = belongsToOwner(request);
  if (!await Belonging.exists(scope)) throw missing();
  await checkMedia(data, scope.owner);
  const record = await Belonging.updateOne(scope, { $set: data });
  if (!record.matchedCount) throw missing();
  response.status(204).end();
}));

router.post("/:id/recovered", asyncRoute(async (request, response) => {
  const record = await Belonging.updateOne(belongsToOwner(request), { $set: { recoveredAt: new Date() } });
  if (!record.matchedCount) throw missing();
  response.status(204).end();
}));

router.delete("/:id", asyncRoute(async (request, response) => {
  const record = await Belonging.deleteOne(belongsToOwner(request));
  if (!record.deletedCount) throw missing();
  response.status(204).end();
}));

router.get("/:id/file", asyncRoute(async (request, response) => {
  const { kind } = z.object({ kind: z.enum(["photo", "proof"]) }).parse(request.query);
  const record = await Belonging.findOne(belongsToOwner(request)).select("photoKey proofKey").lean();
  const key = kind === "photo" ? record?.photoKey : record?.proofKey;
  if (!key) throw missing();
  response.json({ data: { url: await createDownloadUrl(key, 120) } });
}));

router.post("/:id/tag", asyncRoute(async (request, response) => {
  if (!env.FEATURE_RECOVERY_TAGS) throw tagUnavailable();
  const tag = randomBytes(24).toString("base64url");
  const result = await Belonging.updateOne(belongsToOwner(request), { $set: { tag } });
  if (!result.matchedCount) throw missing();
  response.status(201).json({ data: { tag } });
}));

router.delete("/:id/tag", asyncRoute(async (request, response) => {
  if (!env.FEATURE_RECOVERY_TAGS) throw tagUnavailable();
  const result = await Belonging.updateOne(belongsToOwner(request), { $unset: { tag: 1 } });
  if (!result.matchedCount) throw missing();
  response.status(204).end();
}));

async function activeTag(value: unknown) {
  if (!env.FEATURE_BELONGINGS || !env.FEATURE_RECOVERY_TAGS) throw tagUnavailable();
  const tag = tagSchema.parse(value);
  const belonging = await Belonging.findOne({ tag }).select("owner university").lean();
  if (!belonging || !await User.exists({ _id: belonging.owner, university: belonging.university, verified: true, suspendedAt: null })) {
    throw tagUnavailable();
  }
  return { tag, owner: belonging.owner };
}

export const recoveryTags = Router();
recoveryTags.use(tagLimiter);
recoveryTags.get("/:tag", asyncRoute(async (request, response) => {
  await activeTag(request.params.tag);
  response.json({ data: { active: true } });
}));

recoveryTags.post("/:tag/notify", asyncRoute(async (request, response) => {
  if (request.header("x-campusfind-client") !== "1") throw new AppError(403, "Open the CampusFind recovery page to notify the owner.", "RECOVERY_TAG_REQUEST");
  const { tag, owner } = await activeTag(request.params.tag);
  const dedupeKey = "tag:" + tag + ":" + new Date().toISOString().slice(0, 10);
  try {
    await Notification.updateOne({ user: owner, dedupeKey }, { $setOnInsert: {
      user: owner, dedupeKey, kind: "system", title: "Your recovery tag was scanned",
      message: "A finder used your CampusFind tag. Check recent found reports and your belongings.",
    } }, { upsert: true });
  } catch (issue) {
    if (!(issue && typeof issue === "object" && "code" in issue && issue.code === 11000)) throw issue;
  }
  response.status(202).json({ data: { accepted: true } });
}));

export default router;
