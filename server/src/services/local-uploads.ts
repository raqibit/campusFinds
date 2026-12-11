import { model, Schema } from "mongoose";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";

const LocalUpload = model("LocalUpload", new Schema({
  _id: { type: String, required: true },
  body: { type: Buffer, required: true, select: false },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
  createdAt: { type: Date, required: true, default: Date.now },
}, { versionKey: false, autoCreate: false, autoIndex: false }));

export async function saveLocalUpload(input: { key: string; body: Buffer; contentType: string }) {
  await LocalUpload.create({ _id: input.key, body: input.body, contentType: input.contentType, size: input.body.length });
}

export async function localUploadMetadata(key: string) {
  const entry = await LocalUpload.findById(key).select("contentType size").lean();
  if (!entry) throw new AppError(404, "This upload could not be found.", "UPLOAD_NOT_FOUND");
  return { contentType: entry.contentType, contentLength: entry.size };
}

export async function readLocalUpload(key: string) {
  const entry = await LocalUpload.findById(key).select("contentType +body");
  if (!entry) throw new AppError(404, "This upload could not be found.", "UPLOAD_NOT_FOUND");
  return { body: Buffer.from(entry.body), contentType: entry.contentType };
}

export async function listLocalUploads(prefix: string, after?: string) {
  const entries = await LocalUpload.find({ _id: { $gte: prefix, $lt: prefix + "\uffff", ...(after && { $gt: after }) } })
    .select("_id createdAt").sort({ _id: 1 }).limit(1001).lean();
  const page = entries.slice(0, 1000);
  return {
    Contents: page.map(entry => ({ Key: entry._id, LastModified: entry.createdAt })),
    IsTruncated: entries.length > page.length,
    NextContinuationToken: entries.length > page.length ? page.at(-1)?._id : undefined,
  };
}

export async function deleteLocalUploads(keys: string[]) {
  await LocalUpload.deleteMany({ _id: { $in: keys } });
}

const audience = "campusfind-local-upload";

export function localUploadUrl(key: string, disposition: "inline" | "attachment", expiresIn: number) {
  const token = jwt.sign({ key, disposition }, env.JWT_SECRET, {
    algorithm: "HS256", issuer: env.CAMPUS_SHORT_NAME, audience, expiresIn,
  });
  const url = new URL("/api/uploads/local", env.API_PUBLIC_URL);
  url.searchParams.set("ticket", token);
  return url.href;
}

export function verifyLocalUploadTicket(ticket: unknown) {
  if (typeof ticket === "string" && ticket.length <= 2048) {
    try {
      const payload = jwt.verify(ticket, env.JWT_SECRET, { algorithms: ["HS256"], issuer: env.CAMPUS_SHORT_NAME, audience });
      if (typeof payload !== "string" && typeof payload.exp === "number" && typeof payload.key === "string"
        && (payload.disposition === "inline" || payload.disposition === "attachment")) {
        return { key: payload.key, disposition: payload.disposition as "inline" | "attachment" };
      }
    } catch {
      // An expired or invalid ticket cannot grant access to the stored bytes.
    }
  }
  throw new AppError(403, "This download link is invalid or expired.", "INVALID_UPLOAD_LINK");
}
