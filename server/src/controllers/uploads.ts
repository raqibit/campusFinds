import { Enquiry } from "../models/enquiry.js";
import { findActiveCampus } from "../services/campus-workspace.js";
import { Belonging } from "../models/belonging.js";
import { canManageBelongings } from "../services/belongings-access.js";
import { purposes, saveMedia } from "../services/media-uploads.js";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { createPublicImageUrl, deletePrivateObject, getObjectMetadata } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";
import { Report } from "../models/report.js";
import { publicReportFilter } from "../services/report-visibility.js";
import { Claim } from "../models/claim.js";
import { CampusStatus } from "../models/campus-status.js";

export const openPublicImage = asyncRoute(async (request, response) => {
  const key = z.string().min(1).max(500).parse(request.query.key);
  if (!isSafeUploadKey(key, "report-media")) throw new AppError(404, "Image not found.", "MEDIA_NOT_FOUND");

  const campus = await findActiveCampus().select("_id").lean();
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
});

export const uploadFile = asyncRoute(async (request, response) => {
  const purpose = purposes.parse(request.body.purpose);
  if (purpose.startsWith("belonging-") && !canManageBelongings(request.auth!.membership)) {
    throw new AppError(403, "Belonging attachments are unavailable.", "BELONGING_UPLOAD_UNAVAILABLE");
  }
  const file = request.file;
  if (!file) throw new AppError(400, "Choose a file to upload.", "UPLOAD_FILE_REQUIRED");
  response.status(201).json({ data: await saveMedia(purpose, request.auth!.userId, file) });
});

export const releaseFile = asyncRoute(async (request, response) => {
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
  if (await Enquiry.exists({ 'evidence.proof': input.key }) || reportReference || activeClaimReference || previousClaimReference || statusReference || belongingReference) {
    throw new AppError(409, "This file is attached to CampusFind content and cannot be removed.", "UPLOAD_IN_USE");
  }
  await deletePrivateObject(input.key);
  response.status(204).end();
});
