// This check stays on the device. Never persist OCR text, pixels or face coordinates.
export function sensitiveText(value: string) {
  return /\S+@\S+\.\S+|(?:\d[\s./-]*){6,}|\b(?:matric(?:ulation)?|student id|passport|national id|nin|bvn|date of birth)\b/i.test(value);
}

export function stripedRegion(pixels: Uint8ClampedArray, width: number, height: number) {
  // Repeated high contrast transitions on adjacent scan lines suggest a printed code.
  let consecutive = 0;
  for (let y = 0; y < height; y++) {
    let transitions = 0, previous = -1;
    for (let x = 0; x < width; x++) {
      const offset = 4 * (y * width + x);
      const light = (pixels[offset] + 2 * pixels[offset + 1] + pixels[offset + 2]) / 4;
      if (light > 80 && light < 180) continue;
      const level = light >= 180 ? 1 : 0;
      if (previous !== -1 && previous !== level) transitions++;
      previous = level;
    }
    consecutive = transitions >= 24 ? consecutive + 1 : 0;
    if (consecutive >= 5) return true;
  }
  return false;
}

type Detector = new () => { detect(image: HTMLCanvasElement): Promise<{ rawValue?: string }[]> };
export async function checkPhoto(file: File): Promise<string[]> {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return ["preview unavailable"];
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const flags = new Set<string>();
    if (stripedRegion(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)) flags.add("possible printed code");
    const detectors = window as unknown as Record<string, Detector | undefined>;
    await Promise.all(["FaceDetector", "BarcodeDetector", "TextDetector"].map(async name => {
      const Feature = detectors[name];
      if (!Feature) return;
      try {
        const matches = await new Feature().detect(canvas);
        if (!matches.length) return;
        if (name === "TextDetector") {
          if (matches.some(result => sensitiveText(result.rawValue ?? ""))) flags.add("personal details");
        } else flags.add(name === "BarcodeDetector" ? "barcode or QR code" : "face");
      } catch { /* Optional browser feature. Manual review is always available. */ }
    }));
    return [...flags];
  } finally { URL.revokeObjectURL(url); }
}
