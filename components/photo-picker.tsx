import { useEffect, useRef, type ChangeEvent, type ReactNode } from "react";
import { Camera, Check, Images, Pencil, Star, Trash2 } from "lucide-react";
import { prepareSelectedPhoto } from "@/lib/image-preparation";
import { GALLERY_ACCEPT, MAX_REPORT_PHOTOS } from "@/lib/report-photo-validation";
import styles from "./photo-picker.module.css";

interface SourceProps {
  label: string;
  slots: number;
  busy: boolean;
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onSelect: (files: File[]) => void;
  onError: (message: string) => void;
  status?: boolean;
  nativeLabel?: string;
  galleryId?: string;
  cameraOpen?: boolean;
  children?: ReactNode;
}

export function PhotoSources({ label, slots, busy, disabled, onBusy, onSelect, onError, status, nativeLabel, galleryId, cameraOpen, children }: SourceProps) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    if (!files.length || busy || disabled) return;
    onError("");
    onBusy(true);
    const ready: File[] = [];
    const errors: string[] = [];
    try {
      // Decode one at a time to limit peak memory on mobile devices.
      for (const file of files.slice(0, slots)) {
        try {
          ready.push(await prepareSelectedPhoto(file, status ? 1200 : 1800));
        } catch (issue) {
          errors.push(issue instanceof Error ? issue.message : "Choose another photo.");
        }
        if (!mounted.current) return;
      }
      if (ready.length) onSelect(ready);
      if (files.length > slots) errors.push("Up to three photos per report. Check which photos were added.");
      if (errors.length) onError([...new Set(errors)].join(" "));
    } finally {
      input.value = "";
      if (mounted.current) onBusy(false);
    }
  }

  return <div className={styles.sources} aria-busy={busy} style={cameraOpen && !busy ? { display: "none" } : undefined}>
    {children}
    <label>
      <Images size={22} aria-hidden />{label}
      <input id={galleryId} type="file" aria-label={label} accept={GALLERY_ACCEPT} multiple={!status}
        disabled={busy || disabled} onChange={choose} />
    </label>
    {nativeLabel && <label className={styles.native}>
      <Camera size={22} aria-hidden />{nativeLabel}
      <input type="file" aria-label={nativeLabel} accept="image/*" capture="environment" disabled={busy || disabled} onChange={choose} />
    </label>}
    {busy && <span role="status">Preparing photo…</span>}
  </div>;
}

interface TrayProps {
  urls: (string | undefined)[];
  active: number;
  alt: string;
  onActive: (index: number) => void;
  onCover: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onRetake?: () => void;
  disabled: boolean;
  children?: ReactNode;
}

export function PhotoTray({ urls, active, alt, onActive, onCover, onEdit, onRemove, onRetake, disabled, children }: TrayProps) {
  return <div className={styles.tray} role="group" aria-label="Selected photos">
    <div className={styles.focus}>
      {urls[active] && (
        <button type="button" className={styles.openEditor} aria-label="Open photo editor" disabled={disabled} onClick={onEdit}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={urls[active]} alt={alt + " " + (active + 1)} />
        </button>
      )}
      <span aria-live="polite">{active + 1} / {urls.length}{active === 0 && " · Cover"}</span>
      <button type="button" disabled={disabled} onClick={onRemove} aria-label="Remove"><Trash2 size={19} aria-hidden /></button>
    </div>
    <div className={styles.strip} role="group" aria-label="Select a photo">
      {urls.map((url, index) => <button type="button" key={index} aria-pressed={index === active} disabled={disabled}
        aria-label={"Show photo " + (index + 1)} onClick={() => onActive(index)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" />
        <b>{index === active && <Check size={12} strokeWidth={3} aria-hidden />}{index + 1}</b>
      </button>)}
      <small>{urls.length} of {MAX_REPORT_PHOTOS} selected</small>
    </div>
    {children}
    <div className={styles.actions}>
      {active !== 0 && <button type="button" disabled={disabled} onClick={onCover}><Star size={17} aria-hidden />Make cover</button>}
      {onRetake && <button type="button" disabled={disabled} onClick={onRetake}><Camera size={17} aria-hidden />Retake</button>}
      <button type="button" disabled={disabled} onClick={onEdit}><Pencil size={17} aria-hidden />Edit photo</button>
    </div>
  </div>;
}
