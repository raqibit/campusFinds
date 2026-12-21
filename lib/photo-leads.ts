import type { ApiReport } from "./api";
import type { PhotoSuggestion } from "./found-photo";

// This is a preview of public leads only. It cannot create a match or a claim.
export function photoLeads(reports: ApiReport[], hint: PhotoSuggestion, date: string) {
  if (!hint.category) return [];
  const normal = (text: string) => text.toLowerCase().replace(/\bgray\b/g, "grey");
  const colour = normal(hint.colour);
  const day = Date.parse(date);
  return reports.flatMap(report => {
    if (report.isSample || report.type !== "lost" || report.category !== hint.category ||
      (report.status !== "open" && report.status !== "matched")) return [];
    const explicit = normal(report.attributes?.colour || "").match(/[a-z]+/g) || [];
    const words = normal(report.title + " " + report.publicDescription).match(/[a-z]+/g) || [];
    const sameColour = (explicit.length ? explicit : words).some(word => word === colour);
    if (explicit.length && !sameColour) return [];
    const age = report.happenedAt ? Math.floor(Date.parse(report.happenedAt) / 86_400_000) : NaN;
    const days = Math.floor(day / 86_400_000) - age;
    if (days < 0) return [];
    const recent = days <= 3;
    if (!sameColour && !recent) return [];
    return [{ report, sameColour, recent, rank: (sameColour ? 2 : 0) + Number(recent) }];
  }).sort((a, b) => b.rank - a.rank).slice(0, 3);
}
