export const MAX_REPORT_PHOTOS = 3;
export const MAX_REPORT_PHOTO_BYTES = 8 * 1024 * 1024;
export const REPORT_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";
export const GALLERY_ACCEPT = REPORT_PHOTO_ACCEPT + ",image/heic,image/heif,image/avif";

const supportedPhotoTypes = new Set(REPORT_PHOTO_ACCEPT.split(","));

export interface ReportPhotoInput {
  name: string;
  size: number;
  type: string;
  lastModified: number;
}

export type ReportPhotoSelection<T extends ReportPhotoInput> =
  | { photos: T[]; error?: never }
  | { photos: T[]; error: string };

function photoIdentity(photo: ReportPhotoInput) {
  return `${photo.name}:${photo.size}:${photo.lastModified}`;
}

export function appendReportPhotos<T extends ReportPhotoInput>(current: T[], selected: Iterable<T>): ReportPhotoSelection<T> {
  // Preserve the original File object and its attached actual/reference choice.
  const unique = new Map<string, T>();
  for (const photo of [...current, ...selected]) {
    const id = photoIdentity(photo);
    if (!unique.has(id)) unique.set(id, photo);
  }
  const photos = [...unique.values()];
  if (photos.length > MAX_REPORT_PHOTOS) {
    return { photos: current, error: `Choose up to ${MAX_REPORT_PHOTOS} photos for one report.` };
  }
  if (photos.some((photo) => !supportedPhotoTypes.has(photo.type))) {
    return { photos: current, error: "Photos must be JPG, PNG or WEBP files." };
  }
  if (photos.some((photo) => photo.size > MAX_REPORT_PHOTO_BYTES)) {
    return { photos: current, error: "Each photo must be 8 MB or smaller." };
  }
  return { photos };
}
