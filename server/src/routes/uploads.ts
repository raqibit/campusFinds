import { University } from "../models/university.js";
import { env } from "../config/env.js";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { Belonging } from "../models/belonging.js";
import { canManageBelongings } from "../services/belongings-access.js";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { createPublicImageUrl, deletePrivateObject, getObjectMetadata, publicReportImageUrl, putPrivateObject } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";
import { readLocalUpload, verifyLocalUploadTicket } from "../services/local-uploads.js";
import { Report } from "../models/report.js";
import { publicReportFilter } from "../services/report-visibility.js";
import { Claim } from "../models/claim.js";
import { CampusStatus } from "../models/campus-status.js";

const router = Router();
const purposes = z.enum(["report-media", "claim-evidence", "status-media", "belonging-photo", "belonging-proof"]);
const contentTypes = {
  "report-media": new Set(["image/jpeg", "image/png", "image/webp"]),
  "status-media": new Set(["image/jpeg", "image/png", "image/webp"]),
  "claim-evidence": new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
  "belonging-photo": new Set(["image/jpeg", "image/png", "image/webp"]),
  "belonging-proof": new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
} as const;

function sniffContentType(buffer: Buffer) {
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buffer.length >= 5 && buffer.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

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

router.get(
  "/public",
  publicMediaLimiter,
  asyncRoute(async (request, response) => {
    const key = z.string().min(1).max(500).parse(request.query.key);
    if (!isSafeUploadKey(key, "report-media")) throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");

    const campus = await University.findOne({ shortName: env.CAMPUS_SHORT_NAME, active: true }).select("_id");
    const report = campus && await Report.exists({
      ...publicReportFilter(campus._id),
      imageKeys: key,
    });
    if (!report) throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");

    let metadata: Awaited<ReturnType<typeof getObjectMetadata>>;
    try {
      metadata = await getObjectMetadata(key);
    } catch (issue) {
      if (!(issue instanceof AppError) || issue.statusCode !== 404) throw issue;
      throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");
    }
    if (!metadata.contentType?.startsWith("image/") || !metadata.contentLength || metadata.contentLength > maxUploadBytes) {
      throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");
    }
    response.set("Cache-Control", "private, no-store");
    response.redirect(302, await createPublicImageUrl(key, 300));
  }),
);

router.get("/local", publicMediaLimiter, asyncRoute(async (request, response) => {
  if (env.UPLOAD_STORAGE !== "local-mongo") throw new AppError(404, "Upload not found.", "UPLOAD_NOT_FOUND");
  const ticket = verifyLocalUploadTicket(request.query.ticket);
  if (ticket.key.startsWith("report-media/") && await Report.exists({ imageKeys: ticket.key, trashedAt: { $ne: null } }) && !await Report.exists({ imageKeys: ticket.key, trashedAt: null })) throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");
  if (ticket.key.startsWith("status-media/") && !await CampusStatus.exists({ imageKey: ticket.key, hiddenAt: null, expiresAt: { $gt: new Date() } })) {
    throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");
  }
  const object = await readLocalUpload(ticket.key);
  response.set({
    "Cache-Control": "private, no-store",
    "Content-Disposition": ticket.disposition,
    "Content-Type": object.contentType,
  }).send(object.body);
}));

router.use(requireAuth);

router.post(
  "/",
  uploadLimiter,
  multer({ storage: multer.memoryStorage(), limits: { fileSize: maxUploadBytes, files: 1, fields: 1, fieldSize: 8192, parts: 2 } }).single("file"),
  asyncRoute(async (request, response) => {
    const purpose = purposes.parse(request.body.purpose);
    if (purpose.startsWith("belonging-") && !canManageBelongings(request.auth!.membership)) {
      throw new AppError(403, "Belonging attachments are unavailable.", "BELONGING_UPLOAD_UNAVAILABLE");
    }
    const file = request.file;
    if (!file) throw new AppError(400, "Choose a file to upload.", "UPLOAD_FILE_REQUIRED");
    const detectedType = sniffContentType(file.buffer);
    if (!detectedType || detectedType !== file.mimetype || !contentTypes[purpose].has(detectedType as never)) {
      throw new AppError(415, "This file type is not supported.", "UNSUPPORTED_UPLOAD_TYPE");
    }

    let body = file.buffer;
    let contentType = detectedType;
    let extension = detectedType === "application/pdf" ? "pdf" : detectedType.slice("image/".length);
    if (detectedType.startsWith("image/")) {
      const maxDimension = purpose === "status-media" ? 1440 : 2400;
      try {
        body = await sharp(file.buffer, { limitInputPixels: 40_000_000 })
          .rotate()
          .resize({ width: maxDimension, height: maxDimension, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 86, mozjpeg: true })
          .toBuffer();
        contentType = "image/jpeg";
        extension = "jpg";
      } catch {
        throw new AppError(415, "The image could not be decoded safely.", "INVALID_IMAGE");
      }
    }

    const key = `${purpose}/${request.auth!.userId}/${randomUUID()}.${extension}`;
    await putPrivateObject({ key, body, contentType });
    response.status(201).json({ data: { key, contentType, size: body.length, publicUrl: purpose === "report-media" ? publicReportImageUrl(key) : undefined } });
  }),
);

router.post(
  "/release",
  uploadLimiter,
  asyncRoute(async (request, response) => {
    const input = z.object({ purpose: purposes, key: z.string().trim().min(1).max(500) }).parse(request.body);
    if (!isSafeUploadKey(input.key, input.purpose, request.auth!.userId)) {
      throw new AppError(404, "Upload not found.", "UPLOAD_NOT_FOUND");
    }
    const [reportReference, activeClaimReference, previousClaimReference, statusReference, belongingReference] = await Promise.all([
      Report.exists({ imageKeys: input.key }),
      Claim.exists({ proofKeys: input.key }),
      Claim.exists({ "evidenceHistory.proofKeys": input.key }),
      input.purpose === "status-media" ? CampusStatus.exists({ imageKey: input.key }) : null,
      input.purpose.startsWith("belonging-") ? Belonging.exists({ $or: [{ photoKey: input.key }, { proofKey: input.key }] }) : null,
    ]);
    if (reportReference || activeClaimReference || previousClaimReference || statusReference || belongingReference) {
      throw new AppError(409, "This file is attached to CampusFind content and cannot be removed.", "UPLOAD_IN_USE");
    }
    await deletePrivateObject(input.key);
    response.status(204).end();
  }),
);

export default router;
