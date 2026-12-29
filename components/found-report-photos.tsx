import { useState, type ReactNode } from "react";
import { ArrowRight, Camera } from "lucide-react";
import { appendReportPhotos, MAX_REPORT_PHOTOS } from "@/lib/report-photo-validation";
import { FoundCamera } from "./found-camera";
import { LostReportPhotoEditor } from "./lost-report-photo-editor";
import { PhotoSources, PhotoTray } from "./photo-picker";
import styles from "./found-report.module.css";

export type PhotoTool = "camera" | "editor" | null;

interface PhotoProps {
  children?: ReactNode;
  photos: File[];
  previews: (string | undefined)[];
  tool: PhotoTool;
  onTool: (tool: PhotoTool) => void;
  onPhotos: (photos: File[]) => void;
  onNext: () => void;
}

export function FoundReportPhotos({ photos, previews, tool, onTool, onPhotos, onNext, children }: PhotoProps) {
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const [replace, setReplace] = useState(false);
  const [preparing, setPreparing] = useState(false);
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
    const duplicate = result.photos.length !== candidates.length;
    if (duplicate && (retake || result.photos.length === photos.length)) return setError("That photo is already in this report.");
    setError(duplicate ? "Skipped a photo already in this report." : "");
    onPhotos(result.photos);
    if (!retake) setActive(photos.length);
  }

  function makeCover() {
    onPhotos([photo, ...photos.filter((_, i) => i !== active)]);
    setActive(0);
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
    <p className={styles.hint}>{photo ? "Cover names, numbers, codes and faces before sharing." :
      "Keep names, ID numbers and faces out of the frame."}</p>
    {tool === "camera" ? <FoundCamera onSkip={photo ? undefined : () => { onTool(null); onNext(); }} onGallery={canAdd ? () => document.getElementById("found-report-gallery")?.click() : undefined} onCancel={() => onTool(null)}
      onCapture={file => select([file], replace)}
      onError={message => { onTool(null); setError(message); }} />
      : photo ? <PhotoTray urls={previews} active={active} alt="Found item photo" onActive={setActive}
        onCover={makeCover} onRetake={() => openCamera(true)} disabled={preparing}
        onEdit={() => { setError(""); onTool("editor"); }} onRemove={remove} />
        : <button type="button" disabled={preparing} className={styles.open} onClick={() => openCamera(false)}>
        <span><Camera aria-hidden size={32} /></span>Open camera
      </button>}
    {canAdd && <PhotoSources cameraOpen={tool === "camera" && canAdd} galleryId="found-report-gallery" label="Choose from gallery" slots={MAX_REPORT_PHOTOS - photos.length}
      nativeLabel={tool === "camera" || photo ? undefined : "Use phone camera"}
      busy={preparing} onBusy={busy => { if (busy) onTool(null); setPreparing(busy); }} onSelect={files => select(files, tool === "camera" && replace)} onError={setError}>
      {photo && tool !== "camera" && <button type="button" disabled={preparing} onClick={() => openCamera(false)}>
        <Camera size={20} aria-hidden />Add photo
      </button>}
    </PhotoSources>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {!tool && photo && !preparing && children}
    {tool !== "camera" && photo && <button type="button" disabled={preparing} className="primary-app-button" onClick={onNext}>
      {photos.length === 1 ? "Use photo" : "Use photos"} <ArrowRight size={18} aria-hidden />
    </button>}
    {!photo && <small>Choose up to three photos. Large photos are resized on this device.</small>}
    {!photo && <button type="button" disabled={preparing} className={styles.skip} onClick={onNext}>Continue without a photo</button>}
  </section>;
}
