import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { publicReportImageUrl, putPrivateObject } from "./object-storage.js";

export const purposes = z.enum(["report-media", "claim-evidence", "status-media", "belonging-photo", "belonging-proof"]);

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

export async function saveMedia(purpose: z.infer<typeof purposes>, userId: string, file: Pick<Express.Multer.File, "buffer" | "mimetype">) {
  const detectedType = sniffContentType(file.buffer);
  if (!detectedType || detectedType !== file.mimetype || !contentTypes[purpose].has(detectedType)) {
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

  const key = `${purpose}/${userId}/${randomUUID()}.${extension}`;
  await putPrivateObject({ key, body, contentType });
  return { key, contentType, size: body.length, publicUrl: purpose === "report-media" ? publicReportImageUrl(key) : undefined };
}
