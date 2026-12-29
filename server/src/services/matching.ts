import { findCampusLandmark } from "../config/campus-landmarks.js";
import { MatchingJob } from "../models/matching-job.js";
import { localVersion, type LocalFeatures } from "./local-ai.js";
import { env } from "../config/env.js";
import { Types, type UpdateQuery } from "mongoose";
import { Match, type MatchDocument } from "../models/match.js";
import { Notification } from "../models/notification.js";
import { Report } from "../models/report.js";
import { comparePhotoFingerprints, type PhotoFingerprint } from "./photo-fingerprint.js";

export interface MatchableReport {
  _id?: Types.ObjectId | string;
  university?: Types.ObjectId | string;
  reporter?: Types.ObjectId | string;
  type: "lost" | "found";
  title: string;
  category: string;
  publicDescription: string;
  attributes?: { colour?: string | null; brand?: string | null; model?: string | null } | null;
  location: { label: string; latitude?: number | null; longitude?: number | null; unknown?: boolean | null; noticedAt?: string | null };
  happenedAt?: Date | string | null;
  timeWindow?: string | null;
  imageEmbedding?: number[] | null;
  imageEmbeddingModel?: string | null;
  photoFingerprints?: readonly { hash?: string | null; colour: number[] }[] | null;
  textEmbedding?: number[] | null;
  localFeatures?: LocalFeatures | null;
  textEmbeddingModel?: string | null;
}

const stopWords = new Set(["a", "an", "and", "at", "found", "in", "item", "lost", "near", "of", "the", "with"]);

function tokens(value: string) {
  return new Set(
    value
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((token) => token.length > 1 && !stopWords.has(token)),
  );
}

export function tokenSimilarity(left: string, right: string) {
  const a = tokens(left);
  const b = tokens(right);
  if (!a.size || !b.size) return 0;
  const intersection = [...a].filter((token) => b.has(token)).length;
  const union = new Set([...a, ...b]).size;
  return Math.round((intersection / union) * 100);
}

export function cosineSimilarity(left?: number[] | null, right?: number[] | null) {
  if (!left?.length || !right?.length || left.length !== right.length) return 50;
  let dot = 0;
  let normLeft = 0;
  let normRight = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    normLeft += a * a;
    normRight += b * b;
  }
  if (!normLeft || !normRight) return 0;
  const cosine = dot / (Math.sqrt(normLeft) * Math.sqrt(normRight));
  return Math.round(Math.max(0, Math.min(1, cosine)) * 100);
}

function attributeSimilarity(left: MatchableReport, right: MatchableReport) {
  const comparisons: boolean[] = [left.category.toLowerCase() === right.category.toLowerCase()];
  for (const key of ["colour", "brand", "model"] as const) {
    const a = left.attributes?.[key]?.trim().toLowerCase();
    const b = right.attributes?.[key]?.trim().toLowerCase();
    if (a && b) comparisons.push(a === b);
  }
  return Math.round((comparisons.filter(Boolean).length / comparisons.length) * 100);
}

function haversineKm(left: MatchableReport["location"], right: MatchableReport["location"]) {
  if (
    left.latitude == null ||
    left.longitude == null ||
    right.latitude == null ||
    right.longitude == null
  ) return null;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const deltaLat = toRadians(right.latitude - left.latitude);
  const deltaLon = toRadians(right.longitude - left.longitude);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRadians(left.latitude)) *
      Math.cos(toRadians(right.latitude)) *
      Math.sin(deltaLon / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function locationSimilarity(left: MatchableReport, right: MatchableReport) {
  const labels = (place: MatchableReport["location"]) =>
    [place.unknown ? null : place.label, place.noticedAt].filter((label): label is string => Boolean(label));
  const a = labels(left.location);
  const b = labels(right.location);
  if (!a.length || !b.length) return 50;
  const scores = a.flatMap(first => b.map(second => tokenSimilarity(first, second)));
  const distance = haversineKm(left.location, right.location);
  if (distance != null) scores[0] = Math.round(Math.max(0, 100 - distance * 25));
  return Math.max(...scores);
}

function dateSimilarity(left: MatchableReport, right: MatchableReport) {
  if (!left.happenedAt || !right.happenedAt) return 50;
  const day = 86_400_000;
  const distance = Math.abs(new Date(left.happenedAt).getTime() - new Date(right.happenedAt).getTime()) / day;
  const differentWindow = left.timeWindow && right.timeWindow && left.timeWindow !== right.timeWindow;
  return Math.round(Math.max(0, 100 - distance * 10 - (distance < 1 && differentWindow ? 5 : 0)));
}

export type ScoringVersion = "baseline-v1" | "available-evidence-v2" | "context-v3";

const genericWords = new Set([
  "key", "keys", "keyring", "wallet", "wallets", "card", "cards", "identity", "id", "bag", "bags",
  "electronics", "phone", "book", "books", "other", "my", "this", "is", "was", "on", "it", "has",
  "campus", "university", "ibadan", "ui", "missing", "unknown", "small", "large", "some", "one",
]);

function publicClues(report: MatchableReport) {
  const words = tokens(report.title + " " + report.publicDescription);
  return [...words].filter(word => !genericWords.has(word));
}

function normalizedAttribute(value?: string | null) {
  const text = value?.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text || ["unknown", "generic", "none", "other", "n/a"].includes(text)) return undefined;
  return text === "gray" ? "grey" : text;
}

function contextualScore(left: MatchableReport, right: MatchableReport, raw: number,
  factors: { image: number; text: number; attributes: number; location: number; date: number }) {
  const other = new Set(publicClues(right));
  const clues = publicClues(left).filter(word => other.has(word));
  let conflicts = 0;
  let agreements = 0;
  let modelAgrees = false;
  for (const key of ["colour", "brand", "model"] as const) {
    const a = normalizedAttribute(left.attributes?.[key]);
    const b = normalizedAttribute(right.attributes?.[key]);
    if (!a || !b) continue;
    if (a !== b) conflicts += key === "colour" ? 1 : 2;
    else {
      agreements++;
      if (key === "model") modelAgrees = true;
    }
  }
  const sameCategory = left.category.toLowerCase() === right.category.toLowerCase();
  const closePhoto = factors.image >= 87;
  const nearInTime = factors.date >= 80;
  const nearInPlace = factors.location >= 75;
  const specific = clues.length > 0 || agreements > 0;
  // Category, place and date alone cannot distinguish two sets of keys.
  const supported = specific || (closePhoto && nearInTime && nearInPlace);
  const incompatible = !sameCategory || conflicts >= 2;
  const distinct = clues.length >= 2 || modelAgrees || agreements >= 2 || (closePhoto && agreements > 0);
  const corroborated = !incompatible && !conflicts && distinct &&
    (closePhoto || nearInPlace || nearInTime) && !(factors.date < 30 && !closePhoto);
  const adjusted = raw + Math.min(6, agreements * 3) - conflicts * 12;
  const score = Math.max(0, Math.min(100, adjusted, incompatible || !supported ? 49 : 100));
  return { score, factors, corroborated };
}

function canonicalPlace(place: MatchableReport["location"]) {
  return { ...place, label: findCampusLandmark(place.label)?.name ?? place.label,
    noticedAt: place.noticedAt ? findCampusLandmark(place.noticedAt)?.name ?? place.noticedAt : undefined };
}

function strongestPhotoMatch(left: MatchableReport, right: MatchableReport) {
  const usable = (value: { hash?: string | null; colour: number[] }): value is PhotoFingerprint =>
    Boolean(value.hash && /^[a-f\d]{16}$/i.test(value.hash) && value.colour.length === 3);
  const a = (left.photoFingerprints ?? []).filter(usable);
  const b = (right.photoFingerprints ?? []).filter(usable);
  return a.length && b.length ? Math.max(...a.flatMap(photo => b.map(other => comparePhotoFingerprints(photo, other)))) : undefined;
}

export function scoreReports(left: MatchableReport, right: MatchableReport, version: ScoringVersion = "baseline-v1") {
  const hasProviderVectors = Boolean(
    left.imageEmbedding?.length &&
    right.imageEmbedding?.length &&
    left.imageEmbedding.length === right.imageEmbedding.length &&
    left.imageEmbeddingModel &&
    left.imageEmbeddingModel === right.imageEmbeddingModel,
  );
  const fingerprint = hasProviderVectors ? undefined : strongestPhotoMatch(left, right);
  const image = hasProviderVectors ? cosineSimilarity(left.imageEmbedding, right.imageEmbedding) : fingerprint ?? 50;
  const sameEmbeddingModel = left.textEmbeddingModel && left.textEmbeddingModel === right.textEmbeddingModel;
  const text = sameEmbeddingModel && left.textEmbedding?.length && right.textEmbedding?.length
    ? cosineSimilarity(left.textEmbedding, right.textEmbedding)
    : tokenSimilarity(
      `${left.title} ${left.publicDescription}`,
      `${right.title} ${right.publicDescription}`,
    );
  const attributes = attributeSimilarity(left, right);
  const location = version === "context-v3"
    ? locationSimilarity({ ...left, location: canonicalPlace(left.location) }, { ...right, location: canonicalPlace(right.location) })
    : locationSimilarity(left, right);
  const date = dateSimilarity(left, right);
  const textAndMetadata = text * 0.25 + attributes * 0.2 + location * 0.1 + date * 0.1;
  const baseline = version === "available-evidence-v2" && !hasProviderVectors ? textAndMetadata / 0.65 : (hasProviderVectors ? image : 50) * .35 + textAndMetadata;
  const closePhoto = fingerprint !== undefined && fingerprint >= 87 && left.category === right.category;
  const corroborated = text >= 30 || (location >= 80 && date >= 80);
  const visualScore = closePhoto && corroborated ? image * .52 + text * .12 + attributes * .16 + location * .1 + date * .1 : 0;
  const score = Math.round(Math.max(baseline, visualScore));

  const factors = { image, text, attributes, location, date };
  return version === "context-v3" ? contextualScore(left, right, score, factors) : { score, factors, corroborated: true };
}

export function scoreLocalReports(lost: MatchableReport, found: MatchableReport) {
  const a = lost.localFeatures;
  const b = found.localFeatures;
  if (a?.version !== localVersion || b?.version !== localVersion || !a.text?.length || !b.text?.length) return null;
  const baseline = scoreReports(lost, found, "available-evidence-v2");
  const lexical = tokenSimilarity(lost.title + " " + lost.publicDescription, found.title + " " + found.publicDescription);
  const text = Math.round(.55 * cosineSimilarity(a.text, b.text) + .45 * lexical);
  const similarities = (a.photos ?? []).flatMap(x => (b.photos ?? []).map(y => cosineSimilarity(x, y)));
  const image = similarities.length ? Math.max(...similarities) : 50;
  const { attributes, location, date } = baseline.factors;
  const metadata = text * .35 + attributes * .15 + location * .12 + date * .08;
  const score = Math.round(similarities.length ? metadata + image * .30 : metadata / .70);
  const knownPlace = (r: MatchableReport) => !r.location.unknown || Boolean(r.location.noticedAt);
  const specificAttribute = (["brand", "model", "colour"] as const).some(key =>
    lost.attributes?.[key] && lost.attributes[key]?.toLowerCase() === found.attributes?.[key]?.toLowerCase());
  const corroborated = lost.category === found.category && (lexical >= 35 || specificAttribute ||
    (knownPlace(lost) && knownPlace(found) && location >= 80 && Boolean(lost.happenedAt && found.happenedAt) && date >= 80));
  return { score, factors: { image, text, attributes, location, date }, corroborated };
}

function sharedClues(a: MatchableReport, b: MatchableReport) {
  const reasons: string[] = [];
  const places = [b.location.unknown ? "" : b.location.label, b.location.noticedAt].filter(Boolean);
  const sharedPlace = [a.location.unknown ? "" : a.location.label, a.location.noticedAt].find(place =>
    place && places.some(other => other?.toLowerCase() === place.toLowerCase()));
  if (sharedPlace) reasons.push("Both reports mention " + sharedPlace + ".");
  for (const key of ["brand", "model", "colour"] as const) {
    const value = a.attributes?.[key];
    if (value && value.toLowerCase() === b.attributes?.[key]?.toLowerCase()) reasons.push("Same " + key + ": " + value + ".");
  }
  const words = new Set(publicClues(b));
  const shared = publicClues(a).filter(word => words.has(word)).slice(0, 4);
  if (shared.length) reasons.push("Shared item details: " + shared.join(", ") + ".");
  return reasons;
}

// Keep tied suggestions available for manual comparison, without alerting both parties.
export function ambiguousLeaders(first?: number, second?: number) {
  return first !== undefined && first === second;
}

export async function createMatchSuggestions(reportId: string, threshold = env.MATCH_CANDIDATE_THRESHOLD, notificationThreshold = env.MATCH_ALERT_THRESHOLD) {
  const report = await Report.findById(reportId).select("+localFeatures +photoFingerprints +imageEmbedding +imageEmbeddingModel +textEmbedding +textEmbeddingModel").lean();
  if (!report || report.privateClaimFor || report.isSample || !["open", "matched"].includes(report.status)) return [];

  // Publication bounds the candidate search for an unknown date, but never supplies a date signal.
  const anchor = report.happenedAt ?? report.createdAt;
  const window = {
    $gte: new Date(anchor.getTime() - 90 * 86_400_000),
    $lte: new Date(anchor.getTime() + 90 * 86_400_000),
  };
  const candidates = Report.find({
    _id: { $ne: report._id },
    university: report.university,
    isSample: { $ne: true },
    privateClaimFor: null, trashedAt: null,
    reporter: { $ne: report.reporter },
    type: report.type === "lost" ? "found" : "lost",
    status: { $in: ["open", "matched"] },
    $or: [{ happenedAt: window }, { happenedAt: null, createdAt: window }],
  })
    .sort({ createdAt: -1, _id: -1 })
    .select("+localFeatures +photoFingerprints +imageEmbedding +imageEmbeddingModel +textEmbedding +textEmbeddingModel")
    .lean().cursor({ batchSize: 50 });

  const rankedCandidates: { lostId: Types.ObjectId; foundId: Types.ObjectId; lostTitle: string; foundTitle: string;
    lostReporter: Types.ObjectId; foundReporter: Types.ObjectId; reasons: string[]; imageCompared: boolean;
    baseline: ReturnType<typeof scoreReports>; result: ReturnType<typeof scoreReports>; useLocal: boolean; local: ReturnType<typeof scoreLocalReports> }[] = [];
  for await (const candidate of candidates) {
    const lost = report.type === "lost" ? report : candidate;
    const found = report.type === "found" ? report : candidate;
    const left = { ...lost, location: lost.location ?? { label: "", unknown: true } };
    const right = { ...found, location: found.location ?? { label: "", unknown: true } };
    const local = env.LOCAL_AI_URL ? scoreLocalReports(left, right) : null;
    const baseline = scoreReports(left, right, env.MATCH_SCORING_VERSION);
    const useLocal = env.LOCAL_AI_MODE === "live" && Boolean(local);
    const result = useLocal && local ? local : baseline;
    if (result.score < threshold && !(env.LOCAL_AI_URL && env.LOCAL_AI_MODE === "shadow")) continue;
    const reasons = sharedClues(left, right);
    const visual = !useLocal && Boolean(left.photoFingerprints?.length && right.photoFingerprints?.length);
    if (visual && baseline.factors.image >= 87) reasons.unshift("Consented photos look similar.");
    rankedCandidates.push({
      local, baseline, useLocal, reasons, lostId: lost._id, foundId: found._id,
      lostTitle: lost.title, foundTitle: found.title,
      imageCompared: useLocal ? Boolean(left.localFeatures?.photos?.length && right.localFeatures?.photos?.length)
        : visual || Boolean(left.imageEmbedding?.length && left.imageEmbedding.length === right.imageEmbedding?.length && left.imageEmbeddingModel && left.imageEmbeddingModel === right.imageEmbeddingModel),
      lostReporter: lost.reporter,
      foundReporter: found.reporter,
      result,
    });
  }
  rankedCandidates.sort((left, right) => right.result.score - left.result.score);
  if (env.LOCAL_AI_URL && env.LOCAL_AI_MODE === "shadow") {
    const ranked = rankedCandidates.filter(pair => pair.local).sort((a,b) => b.local!.score - a.local!.score);
    await MatchingJob.updateOne({ report: reportId }, { $set: { shadow: { version: localVersion, compared: ranked.length,
      top3: ranked.slice(0,3).map(pair => ({ lost: pair.lostId, found: pair.foundId, score: pair.local!.score,
        baseline: pair.baseline.score, wouldAlert: pair.local!.corroborated && pair.local!.score >= notificationThreshold })) } } });
  }
  const tied = env.MATCH_SCORING_VERSION === "context-v3" &&
    ambiguousLeaders(rankedCandidates[0]?.result.score, rankedCandidates[1]?.result.score);
  const created = [];
  for (const pair of rankedCandidates) {
    const { result, lostId: lostReportId, foundId: foundReportId } = pair;
    if (result.score < threshold) continue;
    const update: UpdateQuery<MatchDocument> = {
      $set: {
        scoringVersion: pair.useLocal ? localVersion : env.MATCH_SCORING_VERSION,
        candidateThreshold: threshold,
        alertThreshold: notificationThreshold,
        score: result.score,
        factors: result.factors,
        reasons: pair.reasons,
        imageCompared: pair.imageCompared,
      },
      $setOnInsert: {
        university: report.university as Types.ObjectId,
        lostReport: lostReportId,
        foundReport: foundReportId,
        status: "suggested",
      },
    };
    update.$unset = { descriptionAssessment: 1 };
    const match = await Match.findOneAndUpdate(
      { lostReport: lostReportId, foundReport: foundReportId },
      update,
      { upsert: true, returnDocument: "after", includeResultMetadata: false },
    );
    if (!match || match.status === "rejected") continue;
    const marked = await Report.updateMany({ _id: { $in: [lostReportId, foundReportId] }, status: { $in: ["open", "matched"] } }, { status: "matched" });
    if (marked.matchedCount !== 2) {
      await Match.updateOne({ _id: match._id, status: "suggested" }, { status: "rejected" });
      continue;
    }
    created.push(match);
    if (!match.notifiedAt && result.score >= notificationThreshold && result.corroborated && !tied) {
      const recipients = new Map<string, { title: string; message: string }>();
      recipients.set(String(pair.lostReporter), {
        title: "Your lost item may have been found",
        message: `${pair.foundTitle} may match your report. ${pair.reasons[0] || "Compare the item details before claiming."}`,
      });
      recipients.set(String(pair.foundReporter), {
        title: "Your found report may match a lost item",
        message: `${pair.lostTitle} may match your found report. ${pair.reasons[0] || "Review the item details."}`,
      });
      await Promise.all([...recipients].map(([user, notice]) => Notification.updateOne(
        { user, dedupeKey: `match:${match.id}:${user}` },
        { $setOnInsert: { user, ...notice, kind: "match", actionPath: `/matches/${match.id}`, dedupeKey: `match:${match.id}:${user}` } },
        { upsert: true },
      )));
      const recorded = await Match.updateOne({ _id: match._id, status: { $ne: "rejected" } }, { notifiedAt: new Date() });
      if (!recorded.matchedCount) {
        await Notification.deleteMany({ kind: "match", actionPath: `/matches/${match.id}` });
      }
    }
  }
  return created;
}

export function toObjectId(value: string) {
  return new Types.ObjectId(value);
}
