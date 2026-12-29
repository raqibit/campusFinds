"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowUpRight, Check, Crop, FlipHorizontal2, Pencil, Redo2, RotateCw, Shield, SlidersHorizontal, Trash2, Type, Undo2, X } from "lucide-react";
import { annotate, applyEdit, clamp, lightFilter, moveBox, neutral, restoreFrame, selection, type Box, type Edit, type Point } from "@/lib/photo-editor";
import { MAX_REPORT_PHOTO_BYTES } from "@/lib/report-photo-validation";
import styles from "./lost-report-photo-editor.module.css";

type EditorProps = {
  file: File;
  onApply: (edited: File) => void;
  onCancel: () => void;
  onRemove: () => void;
};

const tools = [
  ["crop", Crop, "Crop"], ["adjust", SlidersHorizontal, "Adjust"], ["draw", Pencil, "Draw"],
  ["text", Type, "Text"], ["cover", Shield, "Cover"],
] as const;
type Tool = typeof tools[number][0];
const colours = { White: "#ffffff", Black: "#111111", Red: "#ff453a", Yellow: "#ffda35", Green: "#3ee582", Blue: "#339cff" };
const center = { x: .5, y: .5 };
const cover = { left: .2, right: .8, top: .35, bottom: .65 };
const crop = { left: .06, right: .94, top: .06, bottom: .94 };
const adjustments = ["brightness", "contrast", "saturation"] as const;
type Drag = { id: number; start: Point; box: Box; anchor?: Point; points: Point[] };

export function LostReportPhotoEditor(props: EditorProps) {
  const { file } = props;
  return <PhotoEditorSession key={JSON.stringify([file.name, file.size, file.lastModified])} {...props} />;
}

function PhotoEditorSession({ file, onApply, onCancel, onRemove }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  const frame = useRef<HTMLCanvasElement | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [ratio, setRatio] = useState(0);
  const [history, setHistory] = useState<Edit[]>([]);
  const [cursor, setCursor] = useState(0);
  const [tool, setTool] = useState<Tool>();
  const [box, setBox] = useState(cover);
  const [light, setLight] = useState(neutral);
  const [setting, setSetting] = useState<keyof typeof neutral>("brightness");
  const [colour, setColour] = useState<string>(colours.Red);
  const [arrow, setArrow] = useState(false);
  const [weight, setWeight] = useState(1.4);
  const [size, setSize] = useState(9);
  const [label, setLabel] = useState("");
  const [position, setPosition] = useState(center);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selecting = tool === "cover" || tool === "crop";

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        restoreFrame(canvas, image, []);
        source.current = image;
        frame.current = canvas;
        setRatio(canvas.width / canvas.height);
      } catch { setError("Cannot edit this photo on this device."); }
    };
    image.onerror = () => setError("Couldn’t open this photo. Try another one.");
    image.src = url;
    return () => {
      image.onload = image.onerror = null;
      URL.revokeObjectURL(url);
      source.current = frame.current = null;
      modal.close();
    };
  }, [file]);

  useLayoutEffect(() => {
    const canvas = preview.current, base = frame.current;
    if (!canvas || !base) return;
    if (canvas.width !== base.width) canvas.width = base.width;
    if (canvas.height !== base.height) canvas.height = base.height;
    canvas.getContext("2d", { alpha: false })?.drawImage(base, 0, 0);
    if (tool === "text" && label.trim()) annotate(canvas, { kind: "text", value: label.trim(), at: position, size, colour });
  }, [ratio, history, cursor, tool, label, position, size, colour]);

  function choose(next?: Tool) {
    drag.current = null;
    setTool(next);
    setBox(next === "crop" ? crop : cover);
    setLabel("");
    setLight(neutral);
    setPosition(center);
    setError("");
  }

  function update(next: number, edit?: Edit) {
    const base = frame.current, image = source.current;
    if (!base || !image) return;
    try {
      if (edit) {
        applyEdit(base, edit);
        setHistory([...history.slice(0, cursor), edit]);
      } else restoreFrame(base, image, history.slice(0, next));
      setRatio(base.width / base.height);
      setCursor(next);
      setError("");
      if (tool !== "draw") choose();
    } catch {
      // Never export a partly replayed history, which could omit a privacy cover.
      frame.current = null;
      setRatio(0);
      setError("Couldn’t finish this edit. Close the editor and try again.");
    }
  }

  function commit(edit: Edit) { update(cursor + 1, edit); }

  function accept() {
    if (tool === "crop" || tool === "cover") commit({ kind: tool, box });
    if (tool === "text") commit({ kind: "text", value: label.trim(), at: position, size, colour });
    if (tool === "adjust") commit({ kind: "adjust", light });
    if (tool === "draw") choose();
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) };
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || !tool || tool === "adjust") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = point(event);
    const gesture: Drag = { id: event.pointerId, start: p, box, points: [p] };
    drag.current = gesture;
    if (tool === "text") setPosition(p);
    if (!selecting) return;
    const { width, height } = event.currentTarget.getBoundingClientRect();
    const x = Math.abs(p.x - box.left) < Math.abs(p.x - box.right) ? box.left : box.right;
    const y = Math.abs(p.y - box.top) < Math.abs(p.y - box.bottom) ? box.top : box.bottom;
    if (Math.abs(p.x - x) * width <= 22 && Math.abs(p.y - y) * height <= 22) {
      gesture.anchor = { x: x === box.left ? box.right : box.left, y: y === box.top ? box.bottom : box.top };
    } else if (p.x < box.left || p.x > box.right || p.y < box.top || p.y > box.bottom) {
      gesture.anchor = p;
    }
  }

  function move(event: PointerEvent<HTMLDivElement>, finish = false) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const p = point(event);
    if (finish) drag.current = null;
    if (selecting) {
      const next = d.anchor ? selection(d.anchor, p) : moveBox(d.box, p.x - d.start.x, p.y - d.start.y);
      if (next.right - next.left >= .03 && next.bottom - next.top >= .03) setBox(next);
    }
    if (tool === "text") setPosition(p);
    if (tool === "draw" && frame.current && preview.current) {
      const canvas = preview.current;
      d.points.push(p);
      const edit: Edit = { kind: "draw", colour, arrow, points: arrow ? [d.start, p] : d.points, size: weight };
      if (finish) return commit(edit);
      if (arrow) canvas.getContext("2d")?.drawImage(frame.current, 0, 0);
      annotate(canvas, arrow ? edit : { ...edit, points: d.points.slice(-2) });
    }
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    if (!dx && !dy) return;
    event.preventDefault();
    if (tool === "text") setPosition({ x: clamp(position.x + dx * .01), y: clamp(position.y + dy * .01) });
    if (!selecting) return;
    setBox(event.shiftKey ? { ...box, right: clamp(box.right + dx * .01, box.left + .03),
      bottom: clamp(box.bottom + dy * .01, box.top + .03) } : moveBox(box, dx * .01, dy * .01));
  }

  function square() {
    const w = Math.min(1, 1 / ratio), h = Math.min(1, ratio);
    setBox({ left: (1 - w) / 2, right: (1 + w) / 2, top: (1 - h) / 2, bottom: (1 + h) / 2 });
  }

  function save() {
    if (!frame.current || busy) return;
    setBusy(true);
    frame.current.toBlob(blob => {
      if (!frame.current) return;
      if (blob && blob.size <= MAX_REPORT_PHOTO_BYTES) {
        onApply(new File([blob], "edited-photo.jpg", { type: blob.type }));
      } else {
        setError("Couldn’t save this image. Try a smaller crop.");
        setBusy(false);
      }
    }, "image/jpeg", .92);
  }

  const canUndo = !tool || tool === "draw";
  const applyName = tool === "cover" ? "Cover selected area" : tool === "draw" ? "Done drawing" : "Apply " + tool;
  return <dialog className={styles.editor} ref={dialog} aria-label="Edit photo" onCancel={event => {
    event.preventDefault();
    if (!busy) { if (tool) choose(); else onCancel(); }
  }}>
    <div className={styles.top}>
      <button type="button" aria-label={tool ? "Back to tools" : "Discard edits"} disabled={busy} onClick={() => tool ? choose() : onCancel()}><X /></button>
      <button type="button" aria-label="Undo" disabled={!canUndo || !cursor || busy || !ratio} onClick={() => update(cursor - 1)}><Undo2 /></button>
      <button type="button" aria-label="Redo" disabled={!canUndo || cursor === history.length || busy || !ratio} onClick={() => update(cursor + 1)}><Redo2 /></button>
      <button type="button" aria-label="Rotate clockwise" disabled={!!tool || !ratio || busy} onClick={() => commit({ kind: "rotate" })}><RotateCw /></button>
      <button type="button" aria-label="Flip horizontally" disabled={!!tool || !ratio || busy} onClick={() => commit({ kind: "flip" })}><FlipHorizontal2 /></button>
      <button type="button" aria-label="Remove photo" disabled={busy} onClick={onRemove}><Trash2 size={21} /></button>
    </div>
    <div className={styles.viewport}>
      {ratio > 0 ? <div className={styles.frame} style={{ aspectRatio: ratio, width: `min(100cqw, ${ratio * 100}cqh)` }}
        tabIndex={selecting || tool === "text" ? 0 : -1} onKeyDown={nudge}
        onPointerDown={start} onPointerMove={event => move(event)} onPointerUp={event => move(event, true)}
        onPointerCancel={() => { drag.current = null; if (tool === "draw" && frame.current) preview.current?.getContext("2d")?.drawImage(frame.current, 0, 0); }}>
        <canvas ref={preview} role="img" aria-label="Edited photo preview" style={{ filter: tool === "adjust" ? lightFilter(light) : undefined }} />
        {selecting && <div className={tool === "crop" ? styles.crop : styles.mask}
          style={{ inset: `${100 * box.top}% ${100 * (1 - box.right)}% ${100 * (1 - box.bottom)}% ${100 * box.left}%` }}>
          <i /><i /><i /><i />
        </div>}
      </div> : !error && <span role="status">Opening photo…</span>}
    </div>
    <div className={styles.panel}>
      {error && <span role="alert">{error}</span>}
      {!tool ? <div className={styles.tools}>
        {tools.map(([key, Icon, name]) => <button key={key} type="button" disabled={!ratio || busy}
          aria-label={key === "cover" ? "Cover details" : name} onClick={() => choose(key)}><Icon />{name}</button>)}
        <button type="button" aria-label="Use edited photo" className={styles.done} disabled={busy || !ratio || !cursor} onClick={save}>
          {busy ? "…" : <Check size={27} />}
        </button>
      </div> : <>
        {tool === "text" && <input type="text" aria-label="Photo text" placeholder="Type here, then tap to place" maxLength={60}
          autoFocus value={label} onChange={e => setLabel(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (label.trim()) accept(); } }} />}
        {(tool === "text" || tool === "draw") && <div className={styles.palette}>
          {Object.entries(colours).map(([name, value]) => <button key={name} type="button" aria-label={name} aria-pressed={colour === value}
            onClick={() => setColour(value)}><i style={{ background: value }} /></button>)}
          {tool === "draw" && <button type="button" aria-label="Arrow" aria-pressed={arrow} onClick={() => setArrow(!arrow)}><ArrowUpRight /></button>}
        </div>}
        {tool === "adjust" && <div className={styles.row}>{adjustments.map(key =>
          <button key={key} type="button" aria-pressed={setting === key} onClick={() => setSetting(key)}>{key}</button>)}</div>}
        <div className={styles.row}>
          {selecting && <span>Drag to move or resize from a corner</span>}
          {tool === "crop" && <button type="button" onClick={square}>1:1</button>}
          {tool === "draw" && <input aria-label="Stroke width" type="range" min=".4" max="6" step=".2" value={weight} onChange={e => setWeight(Number(e.target.value))} />}
          {tool === "text" && <input aria-label="Text size" type="range" min="4" max="24" value={size} onChange={e => setSize(Number(e.target.value))} />}
          {tool === "adjust" && <><input aria-label={setting} type="range" min="-100" max="100" value={light[setting]}
            onChange={e => setLight({ ...light, [setting]: Number(e.target.value) })} /><output>{light[setting]}</output></>}
          <button type="button" className={styles.done} aria-label={applyName} disabled={!ratio || (tool === "text" && !label.trim())} onClick={accept}><Check /></button>
        </div>
      </>}
    </div>
  </dialog>;
}
