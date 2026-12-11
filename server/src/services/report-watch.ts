import { findCampusLandmark } from "../config/campus-landmarks.js";
import { env } from "../config/env.js";

export function watchWords(value: string) {
  return value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function canonicalWatchPlace(value: string) {
  return (env.CAMPUS_SHORT_NAME === "UI" && findCampusLandmark(value)?.name) || value.trim();
}

export function prepareWatchedReport(report: {
  type: "lost" | "found"; category: string; title: string; publicDescription: string;
  attributes?: { colour?: string | null; brand?: string | null; model?: string | null } | null;
  location?: { label?: string | null; noticedAt?: string | null; unknown?: boolean | null } | null;
}) {
  return {
    type: report.type, category: report.category,
    terms: new Set(watchWords([report.title, report.publicDescription, report.category,
      report.attributes?.colour, report.attributes?.brand, report.attributes?.model,
      report.location?.label, report.location?.noticedAt].filter(Boolean).join(" "))),
    places: [report.location?.unknown ? null : report.location?.label, report.location?.noticedAt]
      .flatMap(place => place ? [watchWords(canonicalWatchPlace(place)).join(" ")] : []),
  };
}

export function matchesReportWatch(report: ReturnType<typeof prepareWatchedReport>, watch: {
  type?: string | null; q?: string | null; category?: string | null; landmark?: string | null;
}) {
  return (!watch.type || watch.type === "all" || watch.type === report.type) && (!watch.category || watch.category === report.category) &&
    (!watch.landmark || report.places.includes(watchWords(canonicalWatchPlace(watch.landmark)).join(" "))) &&
    watchWords(watch.q || "").every(term => report.terms.has(term));
}
