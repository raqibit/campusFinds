import type { z } from "zod";
import type { duplicateCheckSchema } from "../validation/reports.js";
import { Report } from "../models/report.js";
import { interactiveQueryMs } from "../config/database-policy.js";

function words(title: string) {
  return new Set(title.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

// This is an advisory check on the account's own open reports. Idempotency
// of actual publication remains enforced by the unique submission identifier.
export async function duplicateReports(owner: { userId: string; universityId: string }, input: z.infer<typeof duplicateCheckSchema>) {
  const target = words(input.title);
  if (!target.size) return [];
  const candidates = Report.find({
    university: owner.universityId, reporter: owner.userId, type: input.type, category: input.category,
    trashedAt: null, privateClaimFor: null, status: { $in: ["open", "matched"] },
  }).select("title location.label happenedAt").sort({ createdAt: -1, _id: -1 })
    .maxTimeMS(interactiveQueryMs).lean().cursor({ batchSize: 50 });
  const results = [];
  try {
    for await (const row of candidates) {
      const tokens = words(row.title);
      const overlap = [...target].filter(word => tokens.has(word)).length;
      if (overlap / (target.size + tokens.size - overlap) < 0.5) continue;
      results.push({ id: String(row._id), title: row.title, location: row.location?.label, happenedAt: row.happenedAt });
      if (results.length === 3) break;
    }
  } finally { await candidates.close(); }
  return results;
}
