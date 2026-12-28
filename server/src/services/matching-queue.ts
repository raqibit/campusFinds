import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { MatchingJob } from "../models/matching-job.js";
import { Report } from "../models/report.js";
import { env } from "../config/env.js";
import { createImageEmbedding } from "./image-embedding.js";
import { createTextEmbedding, textEmbeddingModel } from "./openai.js";
import { embedText, embedImage, localVersion } from "./local-ai.js";
import { createDownloadUrl, getPrivateObjectBuffer } from "./object-storage.js";
import { createMatchSuggestions } from "./matching.js";
import { fingerprintPhoto, type PhotoFingerprint } from "./photo-fingerprint.js";

const maxAttempts = 5;
const staleLockMs = 2 * 60_000;

export async function enqueueMatchingJob(reportId: string) {
  await MatchingJob.findOneAndUpdate(
    { report: reportId },
    {
      $set: { status: "pending", attempts: 0, nextRunAt: new Date(), lockedAt: null, lastError: null },
      $inc: { revision: 1 },
      $setOnInsert: { report: reportId },
    },
    { upsert: true, returnDocument: "after" },
  );
}

function embeddingInput(report: {
  title: string;
  publicDescription: string;
  category: string;
  attributes?: { colour?: string | null; brand?: string | null; model?: string | null } | null;
}) {
  return [
    report.title,
    report.publicDescription,
    report.category,
    report.attributes?.colour,
    report.attributes?.brand,
    report.attributes?.model,
  ].filter(Boolean).join(". ");
}

export function actualPhotoForMatching(keys: string[] = [], kinds?: readonly string[] | null) {
  return keys.find((_, index) => kinds?.[index] !== "reference");
}

async function enrichReport(reportId: string) {
  const report = await Report.findById(reportId)
    .select("+localFeatures +photoFingerprints +imageKeys +editRevision +matchingConsentAt +imageEmbedding +imageEmbeddingModel +textEmbedding +textEmbeddingSourceHash")
    .lean();
  if (!report || report.privateClaimFor || report.isSample || !["open", "matched"].includes(report.status)) return;

  const update: Record<string, unknown> = {};
  let retryLocal = false;
  const key = actualPhotoForMatching(report.imageKeys ?? [], report.photoKinds);
  const photoKeys = report.matchingConsentAt ? (report.imageKeys ?? []).filter((_, index) => report.photoKinds?.[index] !== "reference") : [];
  let photoBuffers: Promise<Buffer[]> | undefined;
  const readPhotos = () => photoBuffers ??= Promise.all(photoKeys.map(image => getPrivateObjectBuffer(image)));
  if (photoKeys.length && !report.photoFingerprints) {
    try {
      const photos = await Promise.all((await readPhotos()).map(fingerprintPhoto));
      update.photoFingerprints = photos.filter((photo): photo is PhotoFingerprint => Boolean(photo));
    } catch { retryLocal = true; }
  }
  if (env.IMAGE_EMBEDDING_API_URL && report.matchingConsentAt && key) {
    if (!report.imageEmbedding || report.imageEmbeddingModel !== env.IMAGE_EMBEDDING_MODEL) {
      try { update.imageEmbedding = await createImageEmbedding(await createDownloadUrl(key, 300)); }
      catch (error) { console.warn("Image-vector provider was skipped; other match signals remain available.", error); }
      if (update.imageEmbedding) update.imageEmbeddingModel = env.IMAGE_EMBEDDING_MODEL;
    }
  }

  const input = embeddingInput(report);
  if (env.LOCAL_AI_URL && report.localFeatures?.version !== localVersion) {
    try {
      const text = await embedText(input);
      const photos: number[][] = [];
      for (const photo of await readPhotos()) photos.push(await embedImage(photo));
      update.localFeatures = { version: localVersion, text, photos };
    } catch { retryLocal = true; }
  }
  const sourceHash = createHash("sha256").update(input).digest("hex");
  const model = textEmbeddingModel();
  if (env.OPENAI_API_KEY && (report.textEmbeddingSourceHash !== sourceHash || report.textEmbeddingModel !== model || !report.textEmbedding?.length)) {
    try {
      update.textEmbedding = await createTextEmbedding(input);
      update.textEmbeddingModel = update.textEmbedding ? model : undefined;
      update.textEmbeddingSourceHash = update.textEmbedding ? sourceHash : undefined;
    } catch (error) {
      console.warn("Text embedding was skipped; token matching remains available.", error);
    }
  }

  if (Object.keys(update).length) {
    // An edit may replace the image, its classification or consent while the provider responds.
    await Report.updateOne({ _id: report._id, editRevision: report.editRevision ?? null }, { $set: update });
  }
  await createMatchSuggestions(reportId);
  if (retryLocal) throw new Error("Local photo or model enrichment was unavailable. Existing clues have been matched.");
}

async function runJob(job: { _id: unknown; report: unknown; revision: number }) {
  try {
    await enrichReport(String(job.report));
    await MatchingJob.updateOne(
      { _id: job._id, status: "processing", revision: job.revision },
      { $set: { status: "completed", lockedAt: null, lastError: null }, $inc: { attempts: 1 } },
    );
  } catch (error) {
    const attempts = await MatchingJob.findById(job._id).select("attempts revision").lean();
    if (!attempts || attempts.revision !== job.revision) return;
    const nextAttempt = attempts.attempts + 1;
    const failed = nextAttempt >= maxAttempts;
    const lastError = error instanceof Error ? error.message.slice(0, 500) : "Unknown matching error";
    await MatchingJob.updateOne(
      { _id: job._id, status: "processing", revision: job.revision },
      {
        $set: {
          status: failed ? "failed" : "pending",
          lockedAt: null,
          lastError,
          nextRunAt: new Date(Date.now() + Math.min(60_000, 1000 * 2 ** nextAttempt)),
        },
        $inc: { attempts: 1 },
      },
    );
  }
}

export function startMatchingWorker() {
  let stopped = false;
  const loop = (async () => {
    try {
      await MatchingJob.updateMany(
        { status: "processing", lockedAt: { $lt: new Date(Date.now() - staleLockMs) } },
        { $set: { status: "pending", lockedAt: null, nextRunAt: new Date() } },
      );
    } catch (error) {
      console.error("Matching worker could not recover stale jobs during startup.", error);
    }
    while (!stopped) {
      try {
        const now = new Date();
        const job = await MatchingJob.findOneAndUpdate(
          { status: "pending", nextRunAt: { $lte: now } },
          { $set: { status: "processing", lockedAt: now } },
          { returnDocument: "after", sort: { nextRunAt: 1, createdAt: 1 } },
        ).select("report revision").lean();
        if (!job) {
          await delay(1500);
          continue;
        }
        await runJob(job);
      } catch (error) {
        console.error("Matching worker encountered a temporary error", error);
        await delay(3000);
      }
    }
  })();
  return async () => {
    stopped = true;
    await loop;
  };
}
