import { useState, type ChangeEvent, type ReactNode } from "react";
import { ArrowRight, Camera, ImagePlus, Scan, Trash2 } from "lucide-react";
import { appendReportPhotos, MAX_REPORT_PHOTOS, REPORT_PHOTO_ACCEPT } from "@/lib/report-photo-validation";
import { FoundCamera } from "./found-camera";
import { LostReportPhotoEditor } from "./lost-report-photo-editor";
import styles from "./found-report.module.css";

export type PhotoTool = "camera" | "editor" | null;

interface PhotoProps {
  children?: ReactNode;
  photos: File[];
  previews: string[];
  tool: PhotoTool;
  onTool: (tool: PhotoTool) => void;
  onPhotos: (photos: File[]) => void;
  onNext: () => void;
}

export function FoundReportPhotos({ photos, previews, tool, onTool, onPhotos, onNext, children }: PhotoProps) {
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const [replace, setReplace] = useState(false);
  const photo = photos[active];
  const canAdd = photos.length < MAX_REPORT_PHOTOS;

  function openCamera(retake: boolean) {
    setError("");
    setReplace(retake);
    onTool("camera");
  }

  function select(files: File[], retake = false) {
    onTool(null);
    if (!files.length) return;
    const candidates = retake ? photos.map((file, i) => i === active ? files[0] : file) : [...photos, ...files];
    const result = appendReportPhotos([], candidates);
    if (result.error) return setError(result.error);
    if (result.photos.length !== candidates.length) return setError("That photo is already in this report.");
    setError("");
    onPhotos(result.photos);
    if (!retake) setActive(photos.length);
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    select(files);
  }

  function remove() {
    onTool(null);
    setError("");
    onPhotos(photos.filter((_, i) => i !== active));
    setActive(Math.max(0, active - 1));
  }

  if (tool === "editor" && photo) return <LostReportPhotoEditor file={photo} onCancel={() => onTool(null)}
    onApply={edited => select([edited], true)} onRemove={remove} />;

  return <section className={styles.photos} aria-label="Found item photos">
    <p className={styles.hint}>Keep names, ID numbers and faces out of the frame. Photos stay on this device until you publish.</p>
    {tool === "camera" ? <FoundCamera onCancel={() => onTool(null)}
      onCapture={file => select([file], replace)}
      onError={message => { onTool(null); setError(message); }} />
      : photo ? <>
        <div className={styles.preview}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={previews[active]} alt={"Found item photo " + (active + 1)} />
          {photos.length > 1 && <span>{active + 1} / {photos.length}</span>}
        </div>
        {photos.length > 1 && <div className={styles.thumbnails} role="group" aria-label="Select a photo">
          {previews.map((url, index) => <button type="button" key={index} aria-pressed={index === active}
            aria-label={"Show photo " + (index + 1)} onClick={() => setActive(index)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" />
          </button>)}
        </div>}
        <div className={styles.tools}>
          <button type="button" onClick={() => openCamera(true)}><Camera size={18} aria-hidden />Retake</button>
          <button type="button" onClick={() => { setError(""); onTool("editor"); }}><Scan size={18} aria-hidden />Crop or cover details</button>
          <button type="button" onClick={remove}><Trash2 size={18} aria-hidden />Remove</button>
        </div>
      </> : <button type="button" className={styles.open} onClick={() => openCamera(false)}>
        <span><Camera aria-hidden size={32} /></span>Open camera
      </button>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {!tool && photo && children}
    {tool !== "camera" && photo && <button type="button" className="primary-app-button" onClick={onNext}>
      {photos.length === 1 ? "Use photo" : "Use photos"} <ArrowRight size={18} aria-hidden />
    </button>}
    {canAdd && <div className={styles.sources}>
      {photo && tool !== "camera" && <button type="button" onClick={() => openCamera(false)}>
        <Camera size={18} aria-hidden />Add photo
      </button>}
      <label>
        <ImagePlus size={18} aria-hidden />Choose from gallery
        <input type="file" aria-label="Choose from gallery" accept={REPORT_PHOTO_ACCEPT} multiple
          onClick={() => onTool(null)} onChange={choose} />
      </label>
      {tool !== "camera" && <label className={styles.native}>
        <Camera size={18} aria-hidden />Use phone camera
        <input type="file" aria-label="Use phone camera" accept="image/*" capture="environment" onChange={choose} />
      </label>}
    </div>}
    {canAdd && <small>Up to {MAX_REPORT_PHOTOS} photos · JPG, PNG or WebP · 8 MB each</small>}
    {!photo && <button type="button" className={styles.skip} onClick={onNext}>Continue without a photo</button>}
  </section>;
}
