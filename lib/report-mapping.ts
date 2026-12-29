import type { ApiReport } from "@/lib/api";
import type { ItemReport } from "@/lib/types";
import { browserApiBase } from "./client-config";
import { reportCategories } from "../server/src/config/report-options";

function reportPhotoUrl(value: string) {
  // Older records may refer to an earlier API origin. Resolve managed media on the active API.
  const base = browserApiBase();
  if (!base || !value.includes("/api/uploads/public?")) return value;
  try {
    const url = new URL(value, "https://campusfind.invalid");
    const key = url.searchParams.get("key");
    if (url.pathname === "/api/uploads/public" && key?.startsWith("report-media/")) {
      return base + "/uploads/public?key=" + encodeURIComponent(key);
    }
  } catch { /* Unrecognised legacy URLs use the image fallback. */ }
  return value;
}

const eventDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const postedDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });

export function mapApiReport(report: ApiReport): ItemReport {
  const event = report.happenedAt ? new Date(report.happenedAt) : null;
  const posted = report.createdAt ? new Date(report.createdAt) : null;
  const date = event && Number.isFinite(event.getTime())
    ? eventDate.format(event)
    : posted && Number.isFinite(posted.getTime()) ? "Posted " + postedDate.format(posted) : "Date unknown";
  const category = reportCategories.includes(report.category) ? report.category : "Other";
  const title = (typeof report.title === "string" && report.title.trim()) || (category === "Other" ? "Campus item" : category);
  const location = typeof report.location?.label === "string" ? report.location.label.trim() : "";
  const images = Array.isArray(report.imageUrls)
    ? report.imageUrls.filter(value => typeof value === "string" && value.length > 0).map(reportPhotoUrl) : [];
  return {
    id: report._id,
    ownerId: reportOwnerId(report) ?? undefined,
    isSample: report.isSample,
    recoverySummary: report.recoverySummary,
    type: report.type,
    title,
    category,
    description: typeof report.publicDescription === "string" ? report.publicDescription : "",
    ...(report.attributes ? { attributes: report.attributes } : {}),
    location: location || "Location unknown",
    noticedAt: typeof report.location?.noticedAt === "string" ? report.location.noticedAt : undefined,
    locationUnknown: report.location?.unknown || !location,
    happenedAt: event && Number.isFinite(event.getTime()) ? report.happenedAt : null,
    timeWindow: report.timeWindow ?? undefined,
    photoKinds: report.photoKinds,
    resolution: report.resolution,
    latitude: report.location?.latitude,
    longitude: report.location?.longitude,
    date: report.timeWindow && event && Number.isFinite(event.getTime()) ? date + " · " + report.timeWindow : date,
    reporter: typeof report.reporter === "object" && report.reporter?.verified
      ? "Verified campus member"
      : "CampusFind member",
    status: report.status,
    image: images[0],
    images,
    accent: report.type === "found" ? "#e6f7ee" : "#eaf0ff",
    initials: title.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase(),
  };
}

export function displayReportLocation(report: ItemReport) {
  const noticed = report.noticedAt?.trim();
  if (!noticed) return report.locationUnknown ? "Location not specified" : report.location;
  if (!report.locationUnknown) return report.location + " → " + noticed;
  return noticedMissing(noticed);
}

export function noticedMissing(place: string) {
  const label = place.trim();
  const preposition = /^(?:at|in|on|near|by|outside|inside|around|after|before|while|during|when|beside|behind|opposite|between|along|under)\b/i;
  return "Noticed missing " + (preposition.test(label) ? label[0].toLowerCase() + label.slice(1) : "at " + label);
}

export function reportOwnerId(report: Pick<ApiReport, "reporter">) {
  if (typeof report.reporter === "string") return report.reporter;
  return report.reporter?._id || report.reporter?.id || null;
}
