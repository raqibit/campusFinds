import sharp from "sharp";

export type PhotoFingerprint = { hash: string; colour: number[] };

export async function fingerprintPhoto(input: Buffer): Promise<PhotoFingerprint | undefined> {
  const rgb = await sharp(input, { limitInputPixels: 40_000_000 }).rotate()
    .resize(9, 8, { fit: "fill" }).flatten({ background: "white" }).toColourspace("srgb").removeAlpha().raw().toBuffer();
  const brightness: number[] = [];
  const totals: [number, number, number] = [0, 0, 0];
  for (let offset = 0; offset < rgb.length; offset += 3) {
    const red = rgb[offset]!, green = rgb[offset + 1]!, blue = rgb[offset + 2]!;
    totals[0] += red;
    totals[1] += green;
    totals[2] += blue;
    brightness.push(.2126 * red + .7152 * green + .0722 * blue);
  }
  if (Math.max(...brightness) - Math.min(...brightness) < 18) return undefined;
  let bits = 0n;
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      bits = (bits << 1n) | BigInt(brightness[y * 9 + x]! > brightness[y * 9 + x + 1]!);
    }
  }
  return { hash: bits.toString(16).padStart(16, "0"), colour: totals.map(value => Math.round(value / brightness.length)) };
}

export function comparePhotoFingerprints(left: PhotoFingerprint, right: PhotoFingerprint) {
  const bits = (BigInt(`0x${left.hash}`) ^ BigInt(`0x${right.hash}`)).toString(2).replace(/0/g, "").length;
  const colourDifference = left.colour.reduce((total, channel, index) => total + Math.abs(channel - right.colour[index]!), 0) / 3;
  return Math.round(Math.max(0, 100 - 100 * bits / 64 - colourDifference * .35));
}
