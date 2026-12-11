import type { ApiReport } from "@/lib/api";
import type { ItemReport } from "@/lib/types";

export function mapApiReport(report: ApiReport): ItemReport {
  const date = report.happenedAt
    ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(report.happenedAt))
    : "Date unknown";
  return {
    id: report._id,
    ownerId: reportOwnerId(report) ?? undefined,
    isSample: report.isSample,
    type: report.type,
    title: report.title,
    category: report.category,
    description: report.publicDescription,
    ...(report.attributes ? { attributes: report.attributes } : {}),
    location: report.location.label,
    noticedAt: report.location.noticedAt,
    locationUnknown: report.location.unknown,
    happenedAt: report.happenedAt,
    timeWindow: report.timeWindow ?? undefined,
    photoKinds: report.photoKinds,
    resolution: report.resolution,
    latitude: report.location.latitude,
    longitude: report.location.longitude,
    date: report.timeWindow ? date + " · " + report.timeWindow : date,
    reporter: typeof report.reporter === "object" && report.reporter?.verified
      ? "Verified campus member"
      : "CampusFind member",
    status: report.status,
    image: report.imageUrls?.[0],
    images: report.imageUrls,
    accent: report.type === "found" ? "#e6f7ee" : "#eaf0ff",
    initials: report.title.split(" ").slice(0, 2).map((word) => word[0]).join("").toUpperCase(),
  };
}

export function displayReportLocation(report: ItemReport) {
  if (!report.noticedAt) return report.location;
  if (report.locationUnknown) return "Noticed missing at " + report.noticedAt;
  return "Between " + report.location + " and " + report.noticedAt;
}

export function reportOwnerId(report: Pick<ApiReport, "reporter">) {
  if (typeof report.reporter === "string") return report.reporter;
  return report.reporter?._id || report.reporter?.id || null;
}
