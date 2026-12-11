"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { MAX_REPORT_PHOTO_BYTES } from "@/lib/report-photo-validation";
import styles from "./lost-report-photo-editor.module.css";

type Rect = { left: number; top: number; right: number; bottom: number };
type PhotoEdit = { crop: Rect; covers: Rect[] };
type Point = { x: number; y: number };
type Tool = "crop" | "cover";
type EditorProps = {
  file: File;
  onApply: (edited: File) => void;
  onCancel: () => void;
  onRemove: () => void;
};

const startSelection: Rect = { left: 20, top: 25, right: 80, bottom: 75 };
const edgeControls = [
  ["left", "Left edge"], ["right", "Right edge"],
  ["top", "Top edge"], ["bottom", "Bottom edge"],
] as const;

// Keep edits in original image pixels. A later crop must also crop existing covers.
function selectedPixels(selection: Rect, crop: Rect): Rect {
  const width = crop.right - crop.left;
  const height = crop.bottom - crop.top;
  return {
    left: crop.left + Math.floor(width * selection.left / 100),
    top: crop.top + Math.floor(height * selection.top / 100),
    right: crop.left + Math.ceil(width * selection.right / 100),
    bottom: crop.top + Math.ceil(height * selection.bottom / 100),
  };
}

function paintPhoto(canvas: HTMLCanvasElement, image: HTMLImageElement, { crop, covers }: PhotoEdit) {
  const width = crop.right - crop.left;
  const height = crop.bottom - crop.top;
  const scale = Math.min(1, 2048 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Photo editing is unavailable on this device.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, crop.left, crop.top, width, height, 0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#121619";
  for (const box of covers) {
    // Round outward so masking leaves no partially visible edge pixels.
    const left = Math.floor((box.left - crop.left) * canvas.width / width);
    const top = Math.floor((box.top - crop.top) * canvas.height / height);
    const right = Math.ceil((box.right - crop.left) * canvas.width / width);
    const bottom = Math.ceil((box.bottom - crop.top) * canvas.height / height);
    ctx.fillRect(left, top, right - left, bottom - top);
  }
}

export function LostReportPhotoEditor(props: EditorProps) {
  const { file } = props;
  return <PhotoEditorSession key={JSON.stringify([file.name, file.size, file.lastModified])} {...props} />;
}

function PhotoEditorSession({ file, onApply, onCancel, onRemove }: EditorProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const drag = useRef<{ from: Point; pointer: number } | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [history, setHistory] = useState<PhotoEdit[]>([]);
  const [tool, setTool] = useState<Tool | null>(null);
  const [selection, setSelection] = useState<Rect>(startSelection);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const edit = history.at(-1);

  useEffect(() => {
    heading.current?.focus();
    active.current = true;
    const url = URL.createObjectURL(file);
    const source = new Image();
    source.onload = () => {
      const crop = { left: 0, top: 0, right: source.naturalWidth, bottom: source.naturalHeight };
      setHistory([{ crop, covers: [] }]);
      setImage(source);
    };
    source.onerror = () => setError("This photo could not be opened. Remove it or choose another image.");
    source.src = url;
    return () => {
      active.current = false;
      source.onload = null;
      source.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const paintPreview = useCallback((canvas: HTMLCanvasElement | null) => {
    if (canvas && image && edit) {
      try { paintPhoto(canvas, image, edit); }
      catch { setError("This device could not display the photo editor. You can remove the photo."); }
    }
  }, [image, edit]);

  function selectTool(next: Tool) {
    setTool(next);
    setSelection(startSelection);
  }

  function point(event: PointerEvent<HTMLDivElement>): Point {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, 100 * (event.clientX - box.left) / box.width)),
      y: Math.max(0, Math.min(100, 100 * (event.clientY - box.top) / box.height)),
    };
  }

  function moveSelection(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    const from = drag.current.from;
    const to = point(event);
    if (Math.abs(to.x - from.x) < 1 || Math.abs(to.y - from.y) < 1) return;
    setSelection({
      left: Math.floor(Math.min(from.x, to.x)), top: Math.floor(Math.min(from.y, to.y)),
      right: Math.ceil(Math.max(from.x, to.x)), bottom: Math.ceil(Math.max(from.y, to.y)),
    });
  }

  function commitSelection() {
    if (!edit || !tool) return;
    const box = selectedPixels(selection, edit.crop);
    const next = tool === "cover" ? { ...edit, covers: [...edit.covers, box] } : { ...edit, crop: box };
    setHistory([...history, next]);
    setTool(null);
  }

  async function save() {
    if (busy || !edit || !image || tool) return;
    setBusy(true);
    setError("");
    try {
      const canvas = document.createElement("canvas");
      paintPhoto(canvas, image, edit);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (!blob || !blob.size || blob.size > MAX_REPORT_PHOTO_BYTES) {
        throw new Error("Could not save the edited photo. Try a smaller crop.");
      }
      if (active.current) onApply(new File([blob], "edited-photo.jpg", { type: blob.type }));
    } catch (issue) {
      if (active.current) setError(issue instanceof Error ? issue.message : "Could not save this edit.");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  const previewRatio = edit ? (edit.crop.right - edit.crop.left) / (edit.crop.bottom - edit.crop.top) : 1;
  return (
    <section className={styles.editor} aria-label="Edit photo">
      <h2 ref={heading} tabIndex={-1}>Edit photo</h2>
      {tool && <p>{tool === "crop" ? "Select the part to keep." : "Select the details to cover."} Drag on the photo or adjust the edges below.</p>}
      {!image && !error && <p role="status">Opening photo…</p>}
      {image && <div
        className={styles.stage}
        style={{ width: `min(100%, ${previewRatio * 22}rem)`, aspectRatio: previewRatio }}
        data-selecting={Boolean(tool)}
        onPointerDown={(event) => {
          if (!tool || !event.isPrimary || event.button !== 0) return;
          drag.current = { from: point(event), pointer: event.pointerId };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={moveSelection}
        onPointerUp={(event) => { moveSelection(event); drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}
      >
        <canvas ref={paintPreview} role="img" aria-label="Photo preview with current crops and covered areas" />
        {tool && <span aria-hidden="true" className={styles.selection} data-tool={tool} style={{
          left: selection.left + "%", top: selection.top + "%",
          width: (selection.right - selection.left) + "%", height: (selection.bottom - selection.top) + "%",
        }} />}
      </div>}
      {tool && (
        <>
          <details className={styles.controls}>
            <summary>Adjust selection edges</summary>
            {edgeControls.map(([edge, label]) => {
              const min = edge === "right" ? selection.left + 1 : edge === "bottom" ? selection.top + 1 : 0;
              const max = edge === "left" ? selection.right - 1 : edge === "top" ? selection.bottom - 1 : 100;
              return <label key={edge}>{label} <span>{selection[edge]}%</span>
                <input type="range" min={min} max={max} value={selection[edge]} aria-label={label}
                  aria-valuetext={selection[edge] + " percent"} onChange={(e) => setSelection({ ...selection, [edge]: Number(e.target.value) })} />
              </label>;
            })}
          </details>
          <div className={styles.actions}>
            <button type="button" onClick={commitSelection}>{tool === "crop" ? "Apply crop" : "Cover selected area"}</button>
            <button type="button" onClick={() => setTool(null)}>Cancel selection</button>
          </div>
        </>
      )}
      {!tool && <div className={styles.actions}>
        <button type="button" disabled={!image || busy} onClick={() => selectTool("crop")}>Crop photo</button>
        <button type="button" disabled={!image || busy} onClick={() => selectTool("cover")}>Cover details</button>
        {history.length > 1 && <button type="button" disabled={busy} onClick={() => setHistory(history.slice(0, -1))}>Undo last edit</button>}
      </div>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.save} disabled={busy || Boolean(tool) || history.length < 2} onClick={save}>{busy ? "Saving…" : "Use edited photo"}</button>
        <button type="button" disabled={busy} onClick={onCancel}>Cancel edits</button>
        <button type="button" className={styles.remove} disabled={busy} onClick={onRemove}>Remove photo</button>
      </div>
    </section>
  );
}
