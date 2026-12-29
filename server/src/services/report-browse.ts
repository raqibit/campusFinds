import { interactiveQueryMs } from "../config/database-policy.js";
import type { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { Report } from "../models/report.js";
import { reportFieldsForDisplay } from "../presenters/report.js";
import type { reportQuerySchema } from "../validation/reports.js";
import { activeCampusId } from "./campus-workspace.js";
import { interpretReportSearch, reportPageTotal } from "./report-search.js";
import { recoverySummaries } from "./recovery-summary.js";
import { publicReportFilter } from "./report-visibility.js";

export async function browseReports(query: z.infer<typeof reportQuerySchema>) {
  const filter: Record<string, unknown> = publicReportFilter(await activeCampusId());
  const search = interpretReportSearch(query.q ?? "", env.CAMPUS_SHORT_NAME === "UI", query.landmark);
  if (query.type || search.type) filter.type = query.type || search.type;
  if (query.category) filter.category = query.category;
  if (query.from && query.until && query.from > query.until) throw new AppError(422, "Choose an end date on or after the start date.", "INVALID_DATE_RANGE");
  if (query.status) filter.status = query.status;
  if (query.from || query.until) filter.happenedAt = {
    ...(query.from && { $gte: new Date(query.from) }),
    ...(query.until && { $lt: new Date(Date.parse(query.until) + 86400000) }),
  };
  const place = search.place;
  if (place) {
    const labels = { $in: [place.name, ...place.aliases].map((name) => new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i")) };
    filter.$or = [{ "location.label": labels }, { "location.noticedAt": labels }];
  } else if (query.landmark) {
    filter.$or = [{ "location.label": query.landmark }, { "location.noticedAt": query.landmark }];
  }
  if (search.text) {
    filter.$text = { $search: search.text };
  }

  const items = await Report.find(filter).maxTimeMS(interactiveQueryMs)
    .select(reportFieldsForDisplay)
    .populate("reporter", "verified")
    .sort({ createdAt: -1, _id: -1 })
    .skip((query.page - 1) * query.limit)
    .limit(query.limit)
    .lean();
  const [total, summary] = await Promise.all([
    reportPageTotal(query.page, query.limit, items.length, () => Report.countDocuments(filter).maxTimeMS(interactiveQueryMs).exec()),
    recoverySummaries(items),
  ]);
  return { items, summary, meta: { page: query.page, limit: query.limit, total } };
}
