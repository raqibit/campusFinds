import {
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { deleteLocalUploads, listLocalUploads, localUploadMetadata, localUploadUrl, readLocalUpload, saveLocalUpload } from "./local-uploads.js";

const bucket = env.S3_BUCKET;
const region = env.S3_REGION;
const credentials = env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
  ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
  : undefined;

const clientOptions = {
  region,
  forcePathStyle: true,
  credentials,
  // S3-compatible providers can reject the optional SDK checksum headers.
  ...(env.S3_ENDPOINT && {
    requestChecksumCalculation: "WHEN_REQUIRED" as const,
    responseChecksumValidation: "WHEN_REQUIRED" as const,
  }),
};

const internalClient = new S3Client({ ...clientOptions, endpoint: env.S3_ENDPOINT || undefined });
const publicSigner = new S3Client({
  ...clientOptions,
  endpoint: env.S3_PUBLIC_ENDPOINT || env.S3_ENDPOINT || undefined,
});

let bucketSetup: Promise<void> | null = null;

export async function ensureStorageBucket() {
  if (env.NODE_ENV === "production" || env.S3_ENDPOINT?.includes("/storage/v1/s3")) return;
  if (!bucketSetup) {
    bucketSetup = internalClient.send(new CreateBucketCommand({ Bucket: bucket }))
      .then(() => undefined)
      .catch((error: unknown) => {
        const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
        const status = error && typeof error === "object" && "$metadata" in error
          ? (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
          : undefined;
        if (name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists" || status === 409) return;
        bucketSetup = null;
        throw error;
      });
  }
  await bucketSetup;
}

export async function putPrivateObject(input: { key: string; body: Buffer; contentType: string }) {
  return storageRequest(async () => {
    if (env.UPLOAD_STORAGE === "local-mongo") return saveLocalUpload(input);
    await ensureStorageBucket();
    await internalClient.send(new PutObjectCommand({
      Bucket: bucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
      CacheControl: "private, no-store",
    }));
  });
}

async function storageRequest<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (issue) {
    if (issue instanceof AppError) throw issue;
    const name = issue instanceof Error ? issue.name : "UnknownError";
    if (name === "NoSuchKey" || name === "NotFound") throw new AppError(404, "This upload could not be found.", "UPLOAD_NOT_FOUND");
    console.error("Upload storage request failed", { backend: env.UPLOAD_STORAGE, errorName: name });
    throw new AppError(503, "Upload storage is temporarily unavailable. Please try again shortly.", "UPLOAD_STORAGE_UNAVAILABLE");
  }
}

export async function getObjectMetadata(key: string) {
  return storageRequest(async () => {
    if (env.UPLOAD_STORAGE === "local-mongo") return localUploadMetadata(key);
    await ensureStorageBucket();
    const result = await internalClient.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { contentType: result.ContentType, contentLength: result.ContentLength };
  });
}

export async function getPrivateObjectBuffer(key: string) {
  if (env.UPLOAD_STORAGE === "local-mongo") return (await readLocalUpload(key)).body;
  await ensureStorageBucket();
  const result = await internalClient.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!result.Body) throw new Error("Stored object has no body.");
  return Buffer.from(await result.Body.transformToByteArray());
}

export async function createDownloadUrl(key: string, expiresInSeconds = 300) {
  if (env.UPLOAD_STORAGE === "local-mongo") return localUploadUrl(key, "attachment", expiresInSeconds);
  await ensureStorageBucket();
  return getSignedUrl(publicSigner, new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentDisposition: "attachment",
    ResponseCacheControl: "private, no-store",
  }), { expiresIn: expiresInSeconds });
}

export async function createPublicImageUrl(key: string, expiresInSeconds = 300) {
  if (env.UPLOAD_STORAGE === "local-mongo") return localUploadUrl(key, "inline", expiresInSeconds);
  await ensureStorageBucket();
  return getSignedUrl(publicSigner, new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentDisposition: "inline",
    ResponseCacheControl: "private, no-store",
  }), { expiresIn: expiresInSeconds });
}

export async function deletePrivateObject(key: string) {
  if (env.UPLOAD_STORAGE === "local-mongo") return deleteLocalUploads([key]);
  await ensureStorageBucket();
  await internalClient.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function listPrivateObjects(prefix: string, continuationToken?: string) {
  if (env.UPLOAD_STORAGE === "local-mongo") return listLocalUploads(prefix, continuationToken);
  await ensureStorageBucket();
  return internalClient.send(new ListObjectsV2Command({
    Bucket: bucket,
    Prefix: prefix,
    ContinuationToken: continuationToken,
    MaxKeys: 1000,
  }));
}

export async function deletePrivateObjects(keys: string[]) {
  if (!keys.length) return;
  if (env.UPLOAD_STORAGE === "local-mongo") return deleteLocalUploads(keys);
  await ensureStorageBucket();
  const result = await internalClient.send(new DeleteObjectsCommand({
    Bucket: bucket,
    Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
  }));
  if (result.Errors?.length) throw new Error("One or more orphaned uploads could not be deleted.");
}

export function publicReportImageUrl(key: string) {
  const base = env.API_PUBLIC_URL.replace(/\/+$/, "");
  return `${base}/api/uploads/public?key=${encodeURIComponent(key)}`;
}
