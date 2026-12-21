import {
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

const bucket = env.S3_BUCKET;
const region = env.S3_REGION;
const credentials = env.S3_ENDPOINT && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
  ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
  : undefined;

const clientOptions = {
  region,
  forcePathStyle: true,
  credentials,
  // S3-compatible providers can reject the optional SDK checksum headers.
  requestChecksumCalculation: "WHEN_REQUIRED" as const,
  responseChecksumValidation: "WHEN_REQUIRED" as const,
};

const internalClient = new S3Client({ ...clientOptions, endpoint: env.S3_ENDPOINT || undefined });
const publicSigner = env.S3_PUBLIC_ENDPOINT && env.S3_PUBLIC_ENDPOINT !== env.S3_ENDPOINT
  ? new S3Client({ ...clientOptions, endpoint: env.S3_PUBLIC_ENDPOINT })
  : internalClient;

export async function putPrivateObject(input: { key: string; body: Buffer; contentType: string }) {
  return storageRequest(async () => {
    await internalClient.send(new PutObjectCommand({
      Bucket: bucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
      CacheControl: "private, no-store",
    }));
  });
}

// Report only known failure categories. SDK messages can contain signed URLs or keys.
const storageCodes = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENETUNREACH",
  "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "TimeoutError", "AccessDenied",
  "InvalidAccessKeyId", "SignatureDoesNotMatch", "NoSuchBucket", "InvalidBucketName",
  "InvalidRequest", "AuthorizationHeaderMalformed", "RequestTimeTooSkewed", "ServiceUnavailable",
]);

function reportStorageFailure(issue: unknown) {
  const error = issue as { name?: string; code?: string; Code?: string; $metadata?: { httpStatusCode?: number } } | null;
  const status = error?.$metadata?.httpStatusCode;
  const reason = [error?.code, error?.Code, error?.name].find(code => code && storageCodes.has(code));
  console.error(JSON.stringify({
    event: "storage_request_failed", reason: reason ?? "UNKNOWN",
    status: Number.isInteger(status) ? status : undefined,
  }));
}

async function storageRequest<T>(operation: () => Promise<T>) {
  // Never let the SDK fall back to ambient credentials or an unrelated service.
  if (!credentials || (env.NODE_ENV === "test" &&
      (!env.S3_ENDPOINT?.startsWith("http://127.0.0.1:") || env.S3_PUBLIC_ENDPOINT !== env.S3_ENDPOINT))) {
    throw new AppError(503, "Upload storage is unavailable.", "UPLOAD_STORAGE_UNAVAILABLE");
  }
  try {
    return await operation();
  } catch (issue) {
    if (issue instanceof AppError) throw issue;
    const name = issue instanceof Error ? issue.name : "UnknownError";
    if (name === "NoSuchKey" || name === "NotFound") throw new AppError(404, "This upload could not be found.", "UPLOAD_NOT_FOUND");
    reportStorageFailure(issue);
    throw new AppError(503, "Upload storage is temporarily unavailable. Please try again shortly.", "UPLOAD_STORAGE_UNAVAILABLE");
  }
}

export async function getObjectMetadata(key: string) {
  return storageRequest(async () => {
    const result = await internalClient.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { contentType: result.ContentType, contentLength: result.ContentLength };
  });
}

export async function getPrivateObjectBuffer(key: string) {
  return storageRequest(async () => {
    const result = await internalClient.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!result.Body) throw new Error("Stored object has no body.");
    return Buffer.from(await result.Body.transformToByteArray());
  });
}

function signedObject(key: string, disposition: "inline" | "attachment", expiresInSeconds: number) {
  return storageRequest(() => getSignedUrl(publicSigner, new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentDisposition: disposition,
    ResponseCacheControl: "private, no-store",
  }), { expiresIn: expiresInSeconds }));
}

export function createDownloadUrl(key: string, expiresInSeconds = 300) {
  return signedObject(key, "attachment", expiresInSeconds);
}

export function createPublicImageUrl(key: string, expiresInSeconds = 300) {
  return signedObject(key, "inline", expiresInSeconds);
}

export async function deletePrivateObject(key: string) {
  await storageRequest(() => internalClient.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })));
}

export async function listPrivateObjects(prefix: string, continuationToken?: string) {
  return storageRequest(() => internalClient.send(new ListObjectsV2Command({
    Bucket: bucket,
    Prefix: prefix,
    ContinuationToken: continuationToken,
    MaxKeys: 1000,
  })));
}

export async function deletePrivateObjects(keys: string[]) {
  if (!keys.length) return;
  const result = await storageRequest(() => internalClient.send(new DeleteObjectsCommand({
    Bucket: bucket,
    Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
  })));
  if (result.Errors?.length) throw new Error("One or more orphaned uploads could not be deleted.");
}

export function publicReportImageUrl(key: string) {
  const base = env.API_PUBLIC_URL.replace(/\/+$/, "");
  return `${base}/api/uploads/public?key=${encodeURIComponent(key)}`;
}
