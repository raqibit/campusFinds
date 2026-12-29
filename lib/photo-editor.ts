// Geometry stays relative to the current frame, independent of display size and rotation.
export type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };
export type Light = { brightness: number; contrast: number; saturation: number };
export type Edit =
  | { kind: "crop" | "cover"; box: Box }
  | { kind: "rotate" | "flip" }
  | { kind: "adjust"; light: Light }
  | { kind: "text"; value: string; at: Point; colour: string; size: number }
  | { kind: "draw"; points: Point[]; arrow: boolean; colour: string; size: number };

export const neutral: Light = { brightness: 0, contrast: 0, saturation: 0 };
export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));

export function moveBox(box: Box, dx: number, dy: number): Box {
  const x = clamp(dx, -box.left, 1 - box.right);
  const y = clamp(dy, -box.top, 1 - box.bottom);
  return { left: box.left + x, right: box.right + x, top: box.top + y, bottom: box.bottom + y };
}

export function selection(a: Point, b: Point): Box {
  return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
}

export function lightFilter(light: Light) {
  return `brightness(${100 + light.brightness}%) contrast(${100 + light.contrast}%) saturate(${100 + light.saturation}%)`;
}

function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Photo editing is unavailable on this device.");
  return ctx;
}

// Match the interactive CSS preview on browsers with differing canvas filter support.
function adjust(ctx: CanvasRenderingContext2D, light: Light) {
  const { width, height } = ctx.canvas;
  const pixels = ctx.getImageData(0, 0, width, height);
  const data = pixels.data;
  const factor = (1 + light.brightness / 100) * (1 + light.contrast / 100);
  const offset = -1.275 * light.contrast;
  const saturation = 1 + light.saturation / 100;
  for (let i = 0; i < data.length; i += 4) {
    const grey = .213 * data[i] + .715 * data[i + 1] + .072 * data[i + 2];
    for (let c = i; c < i + 3; c++) data[c] = (grey + (data[c] - grey) * saturation) * factor + offset;
  }
  ctx.putImageData(pixels, 0, 0);
}

export function annotate(canvas: HTMLCanvasElement, edit: Extract<Edit, { kind: "text" | "draw" }>) {
  const ctx = context(canvas);
  const { width: w, height: h } = canvas;
  const size = Math.min(w, h) * edit.size / 100;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = edit.colour;
  ctx.lineCap = ctx.lineJoin = "round";
  if (edit.kind === "text") {
    ctx.font = `bold ${size}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = size * .09;
    ctx.strokeStyle = edit.colour === "#111111" ? "white" : "#000b";
    const half = Math.min(.47 * w, ctx.measureText(edit.value).width / 2) + .015 * w;
    const x = clamp(edit.at.x * w, half, w - half);
    const y = clamp(edit.at.y * h, size * .7, h - size * .7);
    ctx.strokeText(edit.value, x, y, w * .94);
    ctx.fillText(edit.value, x, y, w * .94);
  } else {
    const start = edit.points[0], end = edit.points.at(-1)!;
    const x = end.x * w, y = end.y * h;
    ctx.lineWidth = size;
    ctx.beginPath();
    ctx.moveTo(start.x * w, start.y * h);
    if (edit.arrow) {
      const angle = Math.atan2(y - start.y * h, x - start.x * w);
      const length = Math.min(size * 4, Math.hypot(x - start.x * w, y - start.y * h) * .5);
      ctx.lineTo(x, y);
      for (const delta of [-.55, .55]) {
        ctx.moveTo(x, y);
        ctx.lineTo(x - length * Math.cos(angle + delta), y - length * Math.sin(angle + delta));
      }
    } else {
      for (const point of edit.points) ctx.lineTo(point.x * w, point.y * h);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// Keep a single raster for committed edits. Undo replays commands, never a stack of full-size bitmaps.
export function applyEdit(canvas: HTMLCanvasElement, edit: Edit) {
  const { width: w, height: h } = canvas;
  const ctx = context(canvas);
  if (edit.kind === "draw" || edit.kind === "text") return annotate(canvas, edit);
  if (edit.kind === "adjust") return adjust(ctx, edit.light);
  let x = 0, y = 0, width = w, height = h;
  if (edit.kind === "cover" || edit.kind === "crop") {
    const { left, top, right, bottom } = edit.box;
    x = Math.floor(w * left);
    y = Math.floor(h * top);
    width = Math.ceil(w * right) - x;
    height = Math.ceil(h * bottom) - y;
    if (edit.kind === "cover") {
      ctx.fillStyle = "#111111";
      ctx.fillRect(x, y, width, height);
      return;
    }
  }
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  context(scratch).drawImage(canvas, -x, -y);
  canvas.width = edit.kind === "rotate" ? height : width;
  canvas.height = edit.kind === "rotate" ? width : height;
  if (edit.kind === "rotate") ctx.setTransform(0, 1, -1, 0, height, 0);
  if (edit.kind === "flip") ctx.setTransform(-1, 0, 0, 1, width, 0);
  ctx.drawImage(scratch, 0, 0);
  ctx.resetTransform();
  scratch.width = scratch.height = 0;
}

export function restoreFrame(canvas: HTMLCanvasElement, source: HTMLImageElement, edits: Edit[]) {
  const scale = Math.min(1, 1800 / Math.max(source.naturalWidth, source.naturalHeight));
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
  const ctx = context(canvas);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  for (const edit of edits) applyEdit(canvas, edit);
}
