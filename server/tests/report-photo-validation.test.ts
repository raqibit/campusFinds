import assert from "node:assert/strict";
import test from "node:test";
import {
  appendReportPhotos,
  MAX_REPORT_PHOTO_BYTES,
  MAX_REPORT_PHOTOS,
} from "../../lib/report-photo-validation.ts";

const photo = (name: string, overrides: Partial<{ size: number; type: string; lastModified: number }> = {}) => ({
  name,
  size: 1024,
  type: "image/jpeg",
  lastModified: 1,
  ...overrides,
});

test("report photo selection deduplicates files and preserves valid additions", () => {
  const first = photo("wallet.jpg");
  const result = appendReportPhotos([first], [first, photo("wallet-side.jpg")]);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.photos.map((item) => item.name), ["wallet.jpg", "wallet-side.jpg"]);
});

test("report photo selection rejects unsupported files, oversized files, and too many photos", () => {
  assert.match(appendReportPhotos([], [photo("wallet.gif", { type: "image/gif" })]).error || "", /JPG, PNG or WEBP/);
  assert.match(appendReportPhotos([], [photo("wallet.jpg", { size: MAX_REPORT_PHOTO_BYTES + 1 })]).error || "", /8 MB/);
  assert.match(
    appendReportPhotos([], Array.from({ length: MAX_REPORT_PHOTOS + 1 }, (_, index) => photo(`wallet-${index}.jpg`, { lastModified: index }))).error || "",
    /up to 3 photos/,
  );
});
