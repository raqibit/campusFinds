import { MAX_REPORT_PHOTO_BYTES } from "./report-photo-validation";

const prepared = new WeakSet<File>();
const unreadable = "This photo couldn’t be opened. Choose another photo or save it as a JPG.";

function photoFormat(bytes: Uint8Array) {
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  if (header.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (header.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (header.startsWith("RIFF") && header.endsWith("WEBP")) return "image/webp";
  if (/^ftyp(heic|heix|hevc|hevx|mif1|avif)$/.test(header.slice(4))) return "convert";
  return undefined;
}

async function resize(image: HTMLImageElement, file: File, maxSide: number, convert: boolean) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (!convert && scale === 1 && file.size < 250_000) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error(unreadable);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88));
  canvas.width = canvas.height = 0;
  if (!blob || blob.type !== "image/jpeg") throw new Error(unreadable);
  if (!convert && blob.size >= file.size && scale === 1) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
    type: blob.type, lastModified: file.lastModified,
  });
}

// Snapshot mobile picker files while the temporary gallery handle is still readable.
// Validate the same bytes we preview and send, even if the device supplies a stale MIME type.
export async function prepareSelectedPhoto(source: File, maxSide = 1800) {
  if (!source.size) throw new Error(unreadable);
  if (source.size > 24 * 1024 * 1024) throw new Error("Choose a photo under 24 MB or crop it first.");
  const bytes = new Uint8Array(await source.arrayBuffer().catch(() => { throw new Error(unreadable); }));
  const format = photoFormat(bytes);
  if (!format) throw new Error("Photos must be JPG, PNG or WebP files. Try exporting the photo as JPG.");
  const file = new File([bytes], source.name, {
    type: format === "convert" ? source.type : format, lastModified: source.lastModified,
  });
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode().catch(() => { throw new Error(unreadable); });
    const pixels = image.naturalWidth * image.naturalHeight;
    if (!pixels || pixels > 50_000_000) throw new Error("Crop this photo or choose a lower resolution.");
    const photo = await resize(image, file, maxSide, format === "convert");
    if (photo.size > MAX_REPORT_PHOTO_BYTES) throw new Error("The photo is still over 8 MB. Please crop it first.");
    prepared.add(photo);
    return photo;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function prepareImageForUpload(file: File, maxSide: number) {
  return prepared.has(file) ? file : prepareSelectedPhoto(file, maxSide);
}
