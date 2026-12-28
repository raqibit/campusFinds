import { MAX_REPORT_PHOTOS } from "@/lib/report-photo-validation";
import { PhotoSources, PhotoTray } from "./photo-picker";

export type LostPhoto = { file: File; kind: "actual" | "reference" | "" };

interface MediaProps {
  camera: boolean;
  onCamera: () => void;
  photos: LostPhoto[];
  urls: (string | undefined)[];
  active: number;
  preparing: boolean;
  onActive: (index: number) => void;
  onCover: () => void;
  onBusy: (busy: boolean) => void;
  onError: (message: string) => void;
  noPhoto: boolean;
  identityCard: boolean;
  includeIdPhotos: boolean;
  consent: boolean;
  onSelect: (files: File[]) => void;
  onNone: () => void;
  onKind: (index: number, kind: LostPhoto["kind"]) => void;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
  onIncludeIdPhotos: (checked: boolean) => void;
  onConsent: (checked: boolean) => void;
}

export function LostReportMedia(props: MediaProps) {
  const { photos, urls, identityCard, includeIdPhotos } = props;
  const { active, preparing } = props;
  return (
    <div className="lost-fields">
      {!photos.length && !props.camera && <p>Choose up to three photos of your item or a similar one.</p>}
      {photos.length > 0 && <PhotoTray urls={urls} active={active} alt="Selected photo" disabled={preparing}
        onActive={props.onActive} onCover={props.onCover} onEdit={() => props.onEdit(active)} onRemove={() => props.onRemove(active)}>
        <fieldset className="lost-photo" disabled={preparing}>
          <legend>Photo {active + 1} shows</legend>
          {(["actual", "reference"] as const).map(kind => <button key={kind} type="button" className="lost-choice"
            aria-pressed={photos[active].kind === kind} onClick={() => props.onKind(active, kind)}>
            {kind === "actual" ? "My actual item" : "A similar item"}
          </button>)}
        </fieldset>
      </PhotoTray>}
      {photos.length < MAX_REPORT_PHOTOS && <PhotoSources cameraOpen={props.camera} galleryId="lost-report-gallery" label="Add item photos" nativeLabel={props.camera ? undefined : "Take a photo"}
        slots={MAX_REPORT_PHOTOS - photos.length} busy={preparing} onBusy={props.onBusy}
        onSelect={props.onSelect} onError={props.onError}>{!props.camera && <button type="button" disabled={preparing} onClick={props.onCamera}>Open camera</button>}</PhotoSources>}
      {!photos.length && <button className="lost-choice" type="button" disabled={preparing} aria-pressed={props.noPhoto} onClick={props.onNone}>
        I don’t have a photo
      </button>}
      {photos.length > 0 && <p>Published photos are public. Cover names, numbers, barcodes and faces before sharing.</p>}
      {identityCard && photos.length > 0 && <label className="lost-check">
        <input type="checkbox" checked={includeIdPhotos} onChange={e => props.onIncludeIdPhotos(e.target.checked)} />
        I checked the photos for personal details and want them in my public ID report.
      </label>}
      {photos.some(photo => photo.kind === "actual") && (!identityCard || includeIdPhotos) &&
        <label className="lost-check">
          <input type="checkbox" checked={props.consent} onChange={e => props.onConsent(e.target.checked)} />
          Use photos of my actual item to look for similar reports.
        </label>}
    </div>
  );
}
