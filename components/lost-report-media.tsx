import type { ChangeEvent } from "react";
import { Camera, ImagePlus } from "lucide-react";
import { REPORT_PHOTO_ACCEPT } from "@/lib/report-photo-validation";

export type LostPhoto = { file: File; kind: "actual" | "reference" | "" };

interface MediaProps {
  photos: LostPhoto[];
  urls: string[];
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
  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    props.onSelect(Array.from(event.currentTarget.files || []));
    event.currentTarget.value = "";
  }
  return (
    <div className="lost-fields">
      <p>Use a photo of your item or a similar one. You can also describe it without a photo.</p>
      <label className="mobile-upload">
        <input type="file" accept={REPORT_PHOTO_ACCEPT} multiple aria-label="Add item photos"
          onChange={selectFiles} />
        <span><ImagePlus aria-hidden="true" /></span>
        <b>{photos.length ? "Add another photo" : "Add a photo"}</b>
        <small>Up to 3 JPG, PNG or WebP photos · 8 MB each</small>
      </label>
      <label className="lost-choice lost-camera">
        <input type="file" accept={REPORT_PHOTO_ACCEPT} capture="environment" aria-label="Take a photo" onChange={selectFiles} />
        <Camera size={19} aria-hidden="true" /> Take a photo
      </label>
      {!photos.length && <button className="lost-choice" type="button" aria-pressed={props.noPhoto} onClick={props.onNone}>
        I don’t have a photo
      </button>}
      {photos.map(({ file, kind }, index) => (
        <fieldset className="lost-photo" key={index}>
          <legend>Photo {index + 1}</legend>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={urls[index]} alt={`Selected photo ${index + 1}`} />
          <label><span>What does this photo show?</span>
            <select value={kind} onChange={event => props.onKind(index, event.target.value as LostPhoto["kind"])}>
              <option value="">Choose photo type</option>
              <option value="actual">My actual item</option>
              <option value="reference">A similar item (reference image)</option>
            </select>
          </label>
          <div className="lost-actions">
            <button type="button" onClick={() => props.onEdit(index)}>Crop or cover details</button>
            <button type="button" aria-label={`Remove ${file.name}`} onClick={() => props.onRemove(index)}>Remove photo</button>
          </div>
        </fieldset>
      ))}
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
