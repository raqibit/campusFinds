import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { env } from "./config/env.js";
import { embedText, embedImage, localVersion } from "./services/local-ai.js";
import { ambiguousLeaders, scoreLocalReports, scoreReports } from "./services/matching.js";
import { fingerprintPhoto, type PhotoFingerprint } from "./services/photo-fingerprint.js";

const splitSchema = z.enum(["validation", "held-out"]);
const reportSchema = z.object({
  item: z.string().min(1),
  split: splitSchema,
  type: z.enum(["lost", "found"]),
  title: z.string(), category: z.string(), publicDescription: z.string(),
  location: z.object({ label: z.string(), latitude: z.number().optional(), longitude: z.number().optional() }),
  attributes: z.object({ colour: z.string().optional(), brand: z.string().optional(), model: z.string().optional() }).optional(),
  happenedAt: z.iso.date(),
  imageEmbedding: z.array(z.number()).min(1).optional(),
  imageEmbeddingModel: z.string().min(1).optional(),
  actualPhotos: z.array(z.string().min(1)).max(3).optional(),
  evaluationConsent: z.literal(true).optional(),
}).refine(report => !report.imageEmbedding || report.imageEmbeddingModel, "Photo vectors need a model name.")
  .refine(report => !report.actualPhotos?.length || report.evaluationConsent, "Every evaluation photo needs consent for this use.");

const { values, positionals } = parseArgs({ allowPositionals: true, options: { split: { type: "string" }, local: { type: "boolean" } } });
if (positionals.length > 1) throw new Error("Supply one labelled JSON file.");
const splits = values.split ? [splitSchema.parse(values.split)] : splitSchema.options;
const path = positionals[0] || "server/tests/fixtures/matching-synthetic.json";
const fixtureReports = z.array(reportSchema).min(2).parse(JSON.parse(await readFile(path, "utf8")));
if (values.local && !env.LOCAL_AI_URL) throw new Error("--local requires LOCAL_AI_URL.");
const started = performance.now();
const reports = [];
for (const report of fixtureReports) {
  const photoFingerprints: PhotoFingerprint[] = [];
  const photos: number[][] = [];
  for (const file of report.actualPhotos ?? []) {
    const image = await readFile(resolve(dirname(path), file));
    const fingerprint = await fingerprintPhoto(image);
    if (!fingerprint) throw new Error("A consented evaluation photo could not be read.");
    photoFingerprints.push(fingerprint);
    if (values.local) photos.push(await embedImage(image));
  }
  let localFeatures;
  if (values.local) {
    const text = await embedText([report.title, report.publicDescription, report.category,
      report.attributes?.colour, report.attributes?.brand, report.attributes?.model].filter(Boolean).join(". "));
    localFeatures = { version: localVersion, text, photos };
  }
  reports.push({ ...report, localFeatures, photoFingerprints });
}
if (values.local) console.log(JSON.stringify({ reportsEncoded: reports.length, embeddingMs: Math.round(performance.now() - started) }));
const items = new Map<string, string>();
for (const report of reports) {
  if (items.has(report.item) && items.get(report.item) !== report.split) throw new Error("One physical item occurs in both splits.");
  items.set(report.item, report.split);
}

for (const split of splits) {
  const subset = reports.filter(report => report.split === split);
  const found = subset.filter(report => report.type === "found");
  const lost = subset.filter(report => report.type === "lost");
  if (!lost.length || !found.length) throw new Error("Each evaluated split needs lost and found reports.");
  for (const version of (values.local ? ["baseline-v1", "available-evidence-v2", "context-v3", "local"] as const : ["baseline-v1", "available-evidence-v2", "context-v3"] as const)) {
    for (const photo of ["all", "with-photo", "without-photo"]) {
      const queries = lost.filter(report => photo === "all" || Boolean(version === "local"
        ? report.localFeatures?.photos.length
        : report.imageEmbedding?.length || report.photoFingerprints.length) === (photo === "with-photo"));
      if (!queries.length) continue;
      let trueAlerts = 0, hits = 0, returned = 0, relevant = 0, falseAlerts = 0;
      for (const query of queries) {
        const candidates = found.filter(report => Math.abs(Date.parse(query.happenedAt) - Date.parse(report.happenedAt)) <= 90 * 86400000);
        const ranked = candidates.map(report => {
          const local = version === "local" ? scoreLocalReports(query, report) : null;
          const result = version === "local" ? local! : scoreReports(query, report, version);
          return { correct: report.item === query.item, score: result.score, mayAlert: result.corroborated };
        }).sort((a, b) => b.score - a.score);
        const top = ranked.filter(result => result.score >= env.MATCH_CANDIDATE_THRESHOLD).slice(0, 3);
        hits += top.filter(result => result.correct).length;
        returned += top.length;
        relevant += found.filter(report => report.item === query.item).length;
        const tied = version === "context-v3" && ambiguousLeaders(ranked[0]?.score, ranked[1]?.score);
        const alerts = ranked.filter(result => result.mayAlert && result.score >= env.MATCH_ALERT_THRESHOLD &&
          !tied);
        trueAlerts += alerts.filter(result => result.correct).length;
        falseAlerts += alerts.filter(result => !result.correct).length;
      }
      console.log(JSON.stringify({
        split, version, photo, queries: queries.length, returned, relevant,
        candidateThreshold: env.MATCH_CANDIDATE_THRESHOLD, alertThreshold: env.MATCH_ALERT_THRESHOLD,
        precisionAmongTop3: returned ? hits / returned : null,
        recallAt3: relevant ? hits / relevant : null,
        trueAlerts, falseAlertsPerReport: falseAlerts / queries.length,
      }));
    }
  }
}
