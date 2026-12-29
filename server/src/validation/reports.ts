import { z } from "zod";
import { env } from "../config/env.js";
import { findCampusLandmark } from "../config/campus-landmarks.js";
import { reportCategories } from "../config/report-options.js";
import { AppError } from "../lib/errors.js";

const workspaceLandmark = (name: string) => env.CAMPUS_SHORT_NAME === "UI" ? findCampusLandmark(name) : undefined;

const category = z.enum(reportCategories);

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
  }).refine(place => (place.latitude === undefined) === (place.longitude === undefined),
    "Provide both coordinates or choose a named place.").transform(place => place.unknown ? { label: "Location unknown", unknown: true, noticedAt: place.noticedAt } : place),
  happenedAt: z.union([z.string().trim().min(1).max(48), z.number()]).pipe(z.coerce.date()).nullable(),
  timeWindow: z.enum(["morning", "afternoon", "evening", "night"]).nullable().optional(),
  photoKinds: z.array(z.enum(["actual", "reference"])).max(3).optional(),
  imageKeys: z.array(z.string().trim().min(1).max(500)).max(3)
    .refine((keys) => new Set(keys).size === keys.length, "Each report photo must be unique.")
    .optional(),
  consentImageAnalysis: z.boolean().optional(),
});

export function checkEvent(type: string, date: Date | null | undefined, location: { unknown?: boolean | null; noticedAt?: string | null } | null | undefined) {
  if (type === "found" && (!date || location?.unknown || location?.noticedAt)) {
    throw new AppError(422, "A found report needs its discovery date and location.", "INVALID_FOUND_EVENT");
  }
}

export function checkPhotoKinds(kinds: string[] | undefined, count: number) {
  if (kinds && kinds.length !== count) {
    throw new AppError(422, "Choose actual or reference for each report photo.", "INVALID_PHOTO_KINDS");
  }
}

export const duplicateCheckSchema = reportSchema.pick({ type: true, category: true, title: true }).strict();

export const reportEditSchema = reportSchema.partial().omit({ type: true }).extend({
  revision: z.number().int().nonnegative().optional(),
  retainedPhotoUrls: z.array(z.string().min(1).max(2000)).max(3).optional(),
});

export const createReportSchema = reportSchema.extend({
  submissionId: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  belongingId: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
});

export const reportQuerySchema = z.object({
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

export const ownReportQuerySchema = z.object({
  status: z.enum(["open", "matched", "claimed", "returned", "archived", "rejected"]).optional(),
  category: category.optional(),
  type: z.enum(["lost", "found"]).optional(),
  trash: z.enum(["true", "false"]).optional(),
  active: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().positive().max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
