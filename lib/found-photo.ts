import type { ItemCategory } from "./types";

export interface PhotoSuggestion {
  colour: string;
  category?: ItemCategory;
  title?: string;
  description?: string;
}

function colourName(r: number, g: number, b: number) {
  const high = Math.max(r, g, b), low = Math.min(r, g, b);
  const spread = high - low;
  if (high < 58 && spread < 28) return "Black";
  if (spread < Math.max(16, high * 0.16)) return high > 215 ? "White" : "Grey";
  const hue = (360 + 60 * (high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread)) % 360;
  if (hue < 15 || hue >= 345) return low > 120 ? "Pink" : "Red";
  if (hue < 48) return high < 180 ? "Brown" : "Orange";
  if (hue < 69) return "Yellow";
  if (hue < 172) return "Green";
  if (hue < 255) return "Blue";
  return hue < 305 ? "Purple" : "Pink";
}

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

// Work only on a small preview. An uneven background or fragmented scene is a
// reason to abstain. Shape is a hint for the finder, never proof of identity.
export function analysePreview(pixels: Uint8ClampedArray, width: number, height: number): PhotoSuggestion | null {
  const size = width * height;
  if (Math.min(width, height) < 16 || pixels.length !== size * 4) return null;
  const rim: number[] = [];
  for (let i = 0; i < size; i++) {
    if (i < width || i >= size - width || i % width === 0 || i % width === width - 1) rim.push(i);
  }
  const [r, g, b] = [0, 1, 2].map(c => median(rim.map(i => pixels[4 * i + c])));
  const distance = (i: number) => Math.hypot(pixels[4*i] - r, pixels[4*i+1] - g, pixels[4*i+2] - b);
  const noise = median(rim.map(distance));
  if (noise > 68) return null;
  const threshold = Math.max(38, 2.8 * noise);
  const mask = new Uint8Array(size);
  let total = 0;
  for (let i = 0; i < size; i++) {
    if (pixels[4*i+3] > 175 && distance(i) > threshold) { mask[i] = 1; total++; }
  }
  if (total < size * .06 || total > size * .88) return null;
  // Keep the largest connected object and reject photos with several competing objects.
  let object: number[] = [];
  for (let start = 0; start < size; start++) {
    if (!mask[start]) continue;
    const part = [start];
    mask[start] = 0;
    const visit = (i: number) => { if (mask[i]) { mask[i] = 0; part.push(i); } };
    for (let j = 0; j < part.length; j++) {
      const i = part[j];
      if (i % width) visit(i - 1);
      if (i % width !== width - 1) visit(i + 1);
      if (i >= width) visit(i - width);
      if (i + width < size) visit(i + width);
    }
    if (part.length > object.length) object = part;
  }
  if (object.length < total * .67) return null;
  const votes = new Map<string, number>();
  let left = width, top = height, right = 0, bottom = 0;
  for (const i of object) {
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    const label = colourName(pixels[i*4], pixels[i*4+1], pixels[i*4+2]);
    votes.set(label, (votes.get(label) || 0) + 1);
  }
  const [colour, count] = [...votes].sort((a, b) => b[1] - a[1])[0];
  if (count < object.length * .5) return null;
  const w = right - left + 1, h = bottom - top + 1;
  const fill = object.length / (w * h);
  const aspect = Math.max(w / h, h / w);
  const dark = colour === "Black" || colour === "Brown";
  let category: ItemCategory | undefined;
  let item = "";
  if (fill >= .79) {
    if (dark && aspect >= 1.15 && aspect <= 1.65) { category = "Wallet"; item = "wallet"; }
    else if (aspect >= 1.78 && aspect < 2.45 && (dark || colour === "Grey")) { category = "Electronics"; item = "phone"; }
    else if (colour === "White" && aspect >= 1.49 && aspect <= 1.7) { category = "Identity card"; item = "ID card"; }
    else if (!dark && h > w && aspect >= 1.2 && aspect < 1.49) { category = "Books"; item = "book"; }
  }
  if (!category) return { colour };
  return { category, colour, title: colour + " " + item, description: "A " + colour.toLowerCase() + " " + item + " with a rectangular outline." };
}

export async function suggestPhoto(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  const scale = 96 / Math.max(image.naturalWidth, image.naturalHeight);
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.width || !canvas.height) return null;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const preview = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return analysePreview(preview.data, preview.width, preview.height);
}
