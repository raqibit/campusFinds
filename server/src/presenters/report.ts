import type { Types } from "mongoose";
import type { ReportDocument } from "../models/report.js";
import { publicReportImageUrl } from "../services/object-storage.js";
import { legacyPhotos } from "../services/report-media.js";
import { isSafeUploadKey } from "../services/storage-keys.js";

export const reportFieldsForDisplay = "university reporter type title category publicDescription attributes location happenedAt timeWindow status resolution imageUrls photoKinds createdAt updatedAt isSample +imageKeys +handoverClaim";

type DisplayReport = Pick<ReportDocument,
  "university" | "type" | "title" | "category" | "publicDescription" | "attributes" |
  "location" | "happenedAt" | "timeWindow" | "status" | "resolution" | "imageUrls" |
  "photoKinds" | "createdAt" | "updatedAt" | "isSample" | "imageKeys"
> & { _id: Types.ObjectId; reporter?: Types.ObjectId | { verified?: boolean } | null; handoverClaim?: Types.ObjectId | null };

export function publicLocation(place: DisplayReport["location"]) {
  if (!place) return undefined;
  const { label, noticedAt, unknown, latitude, longitude } = place;
  return {
    label, noticedAt, unknown,
    ...(typeof latitude === "number" && typeof longitude === "number" && {
      latitude: Math.round(latitude * 1000) / 1000,
      longitude: Math.round(longitude * 1000) / 1000,
    }),
  };
}

// Keep this allowlist independent of the database projection. A future query
// that selects evidence, moderation fields or identifiers must still be safe.
export function publicReport(report: DisplayReport) {
  const { reporter, attributes, imageKeys, imageUrls } = report;
  const keys = imageKeys?.filter(key => isSafeUploadKey(key, "report-media")) ?? [];
  const { _id, university, type, title, category, publicDescription, happenedAt,
    timeWindow, status, resolution, photoKinds, createdAt, updatedAt, isSample } = report;
  return {
    _id, university, type, title, category, publicDescription, happenedAt,
    timeWindow, status, resolution, photoKinds, createdAt, updatedAt, isSample,
    ...(report.handoverClaim && status !== "returned" && {reserved:true}),
    location: publicLocation(report.location),
    ...(attributes && { attributes: { colour: attributes.colour, brand: attributes.brand, model: attributes.model } }),
    ...(reporter && { reporter: { verified: "verified" in reporter && reporter.verified === true } }),
    imageUrls: imageKeys?.length ? [...keys.map(publicReportImageUrl), ...legacyPhotos(imageUrls, imageKeys)] : imageUrls,
  };
}
