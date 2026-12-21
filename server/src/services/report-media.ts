import { AppError } from "../lib/errors.js";
import { getObjectMetadata } from "./object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "./storage-keys.js";

// Both creation and editing accept at most three new photos. Authorise the
// entire set before asking the storage provider for any object metadata.
export async function validateReportMedia(keys: readonly string[], userId: string) {
  if (keys.some(key => !isSafeUploadKey(key, "report-media", userId))) {
    throw new AppError(403, "This photo upload does not belong to your account.", "REPORT_MEDIA_FORBIDDEN");
  }
  const metadata = await Promise.all(keys.map(key => getObjectMetadata(key)));
  if (metadata.some(file => !file.contentType?.startsWith("image/") ||
    !file.contentLength || file.contentLength < 0 || file.contentLength > maxUploadBytes)) {
    throw new AppError(422, "One or more report images are invalid or too large.", "INVALID_REPORT_MEDIA");
  }
}

export function legacyPhotos(urls?: string[] | null, keys?: string[] | null) {
  if (!Array.isArray(urls)) return [];
  const stored = Array.isArray(keys) ? keys : [];
  return urls.filter(url => typeof url === "string" && !stored.some(key => url.endsWith("?key=" + encodeURIComponent(key))));
}
