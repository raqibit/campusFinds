import { useEffect, useState, type FormEvent } from "react";
import { ImagePlus, RefreshCw, X } from "lucide-react";
import { CompactHeader } from "@/components/campusfind-ui";
import { CampusLocationField, type ReportLocation } from "@/components/campus-location-field";
import { categories } from "@/components/report-ui";
import { usePhotoPrivacy } from "./use-photo-privacy";
import { usePhotoPreviews } from "@/components/use-photo-previews";
import { LostReportPhotoEditor } from "@/components/lost-report-photo-editor";
import type { PhotoKind, TimeWindow } from "@/lib/types";
import { getManagedReport, releaseUpload, updateReport, uploadFile, type ApiReport, type ApiSession, type ManagedReport } from "@/lib/api";
import { PhotoSources } from "./photo-picker";
import { appendReportPhotos, MAX_REPORT_PHOTOS } from "@/lib/report-photo-validation";

export function ReportEditView({
  id,
  session,
  onBack,
  onSaved,
}: {
  id: string;
  session: ApiSession;
  onBack: () => void;
  onSaved: (report: ApiReport) => void;
}) {
  const [report, setReport] = useState<ManagedReport | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void getManagedReport(session.token, id)
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((issue) => {
        if (active) setError(issue instanceof Error ? issue.message : "This report could not be opened.");
      });
    return () => { active = false; };
  }, [attempt, id, session.token]);

  return (
    <main className="mobile-page create-page">
      <CompactHeader title="Edit report" onBack={onBack} backDisabled={saving} />
      {error ? (
        <div className="workflow-note">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="secondary-app-button"
            onClick={() => {
              setError("");
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : !report ? (
        <p className="workflow-note" role="status">Opening your report…</p>
      ) : report.editable ? (
        <ReportEditor
          key={report.id + ":" + report.revision}
          report={report}
          token={session.token}
          saving={saving}
          setSaving={setSaving}
          onSaved={onSaved}
        />
      ) : (
        <div className="empty-workflow">
          <h2>Editing is unavailable</h2>
          <p>Reports can be edited while open and before an ownership claim starts.</p>
          <button type="button" className="secondary-app-button" onClick={onBack}>Back to My reports</button>
        </div>
      )}
    </main>
  );
}

function ReportEditor({
  report,
  token,
  saving,
  setSaving,
  onSaved,
}: {
  report: ManagedReport;
  token: string;
  saving: boolean;
  setSaving: (value: boolean) => void;
  onSaved: (report: ApiReport) => void;
}) {
  const initialDate = report.happenedAt?.slice(0, 10) ?? "";
  const initialColour = report.attributes?.colour || "";
  const initialBrand = report.attributes?.brand || "";
  const initialModel = report.attributes?.model || "";

  const [draft, setDraft] = useState({
    title: report.title,
    category: report.category,
    description: report.publicDescription,
    colour: initialColour,
    brand: initialBrand,
    model: initialModel,
    date: initialDate,
    unknown: Boolean(report.location.unknown),
    noticedAt: report.location.noticedAt ?? "",
    timeWindow: report.timeWindow ?? "",
    privateDetails: report.privateDetails || "",
  });
  const [location, setLocation] = useState<ReportLocation>(report.location);
  const [kept, setKept] = useState(report.photos);
  const [photos, setPhotos] = useState<File[]>([]);
  const [kinds, setKinds] = useState(new Map<File, PhotoKind>());
  const [editingPhoto, setEditingPhoto] = useState<File | null>(null);
  const photoUrls = usePhotoPreviews(photos);
  const privacy = usePhotoPrivacy(photos);
  const [consent, setConsent] = useState(report.consentImageAnalysis);
  const [error, setError] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const photoCount = kept.length + photos.length;
  const photosChanged = photos.length > 0 || kept.length !== report.photos.length ||
    kept.some(photo => (photo.kind ?? "actual") !== (report.photos.find(original => original.url === photo.url)?.kind ?? "actual"));
  const hasActual = kept.some(photo => photo.kind !== "reference") ||
    photos.some(photo => report.type === "found" || kinds.get(photo) === "actual");
  const allowAnalysis = hasActual && consent;
  const attributesDirty =
    draft.colour !== initialColour || draft.brand !== initialBrand || draft.model !== initialModel;
  const dirty =
    photosChanged ||
    allowAnalysis !== report.consentImageAnalysis ||
    attributesDirty ||
    draft.title !== report.title ||
    draft.category !== report.category ||
    draft.description !== report.publicDescription ||
    draft.date !== initialDate ||
    draft.unknown !== Boolean(report.location.unknown) ||
    draft.noticedAt !== (report.location.noticedAt ?? "") ||
    draft.timeWindow !== (report.timeWindow ?? "") ||
    draft.privateDetails !== (report.privateDetails || "") ||
    location.label !== report.location.label ||
    location.latitude !== report.location.latitude ||
    location.longitude !== report.location.longitude;

  function addPhotos(files: File[]) {
    const result = appendReportPhotos(photos, files);
    if (result.error || result.photos.length + kept.length > MAX_REPORT_PHOTOS) {
      setPhotoError(result.error || "Keep up to three photos. Remove an existing photo to add another.");
      return;
    }
    setPhotoError("");
    setPhotos(result.photos);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (privacy.blocked || saving || preparing || editingPhoto || !dirty) return;
    if (report.type === "lost" && photos.some(file => !kinds.has(file))) {
      setError("Choose what each new photo shows.");
      return;
    }
    setSaving(true);
    setError("");
    const uploaded: string[] = [];
    try {
      for (const photo of photos) {
        uploaded.push((await uploadFile(token, photo, "report-media")).key);
      }
      const saved = await updateReport(token, report.id, {
        revision: report.revision,
        title: draft.title,
        category: draft.category,
        publicDescription: draft.description,
        attributes: {
          colour: draft.colour.trim(),
          brand: draft.brand.trim(),
          model: draft.model.trim(),
        },
        location: {
          ...(draft.unknown ? { label: "Location unknown", unknown: true } : location),
          unknown: draft.unknown,
          noticedAt: draft.noticedAt.trim() || undefined,
        },
        ...(draft.timeWindow !== (report.timeWindow ?? "") ? { timeWindow: draft.timeWindow as TimeWindow || null } : {}),
        ...(initialDate !== draft.date ? { happenedAt: draft.date ? new Date(draft.date).toISOString() : null } : {}),
        ...(report.type === "found" ? { privateDetails: draft.privateDetails } : {}),
        ...(allowAnalysis !== report.consentImageAnalysis ? { consentImageAnalysis: allowAnalysis } : {}),
        ...(photosChanged
          ? {
              imageKeys: [...kept.flatMap((photo) => (photo.key ? [photo.key] : [])), ...uploaded],
              retainedPhotoUrls: kept.filter((photo) => !photo.key).map((photo) => photo.url),
              photoKinds: [
                ...kept.filter(photo => photo.key).map(photo => photo.kind ?? "actual"),
                ...photos.map(file => kinds.get(file) ?? "actual"),
                ...kept.filter(photo => !photo.key).map(photo => photo.kind ?? "actual"),
              ],
            }
          : {}),
      });
      onSaved(saved);
    } catch (issue) {
      await Promise.allSettled(uploaded.map((key) => releaseUpload(token, key, "report-media")));
      setError(issue instanceof Error ? issue.message : "Your changes couldn’t be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="edit-report-form" onSubmit={(event) => void save(event)}>
      <section className="create-step">
        <h1>Update your report</h1>
        <p className="step-copy">CampusFind will check for possible matches using the updated details.</p>
        <fieldset disabled={saving} className="mobile-form">
          <label>
            <span>Item name</span>
            <input
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              minLength={3}
              maxLength={100}
              required
            />
          </label>
          <label>
            <span>Category</span>
            <select
              value={draft.category}
              onChange={(event) => setDraft({ ...draft, category: event.target.value as ManagedReport["category"] })}
              required
            >
              {categories.filter(({ label }) => label !== "All").map(({ label }) => (
                <option key={label}>{label}</option>
              ))}
            </select>
          </label>
          {report.type === "lost" && <label><input type="checkbox" checked={draft.unknown}
            onChange={event => { setDraft({ ...draft, unknown: event.target.checked }); if (!event.target.checked && report.location.unknown && location.label === "Location unknown") setLocation({ label: "" }); }} />I’m unsure where I last had it</label>}
          {!draft.unknown && <CampusLocationField label={report.type === "lost" ? "Last seen" : "Found at"} value={location} onChange={setLocation} />}
          {report.type === "lost" && report.location.noticedAt && <label><span>Where you noticed it missing (optional)</span><input value={draft.noticedAt} minLength={2} maxLength={150} onChange={event => setDraft({ ...draft, noticedAt: event.target.value })} /></label>}
          <label>
            <span>{report.type === "lost" ? "Last-seen date (if known)" : "Date"}</span>
            <input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} required={report.type === "found"} />
          </label>
          {report.type === "lost" && report.timeWindow && <label><span>Approximate time</span><select value={draft.timeWindow}
            onChange={event => setDraft({ ...draft, timeWindow: event.target.value })}>
            <option value="">Unsure</option>{["morning", "afternoon", "evening", "night"].map(period => <option key={period} value={period}>{period}</option>)}
          </select></label>}
          <label>
            <span>Public description</span>
            <textarea
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              rows={4}
              minLength={10}
              maxLength={1000}
              required
            />
          </label>
          <div className="attribute-fields">
            <label>
              <span>Colour <small>(optional)</small></span>
              <input value={draft.colour} maxLength={50} onChange={(event) => setDraft({ ...draft, colour: event.target.value })} />
            </label>
            {report.attributes?.brand && <label>
              <span>Brand <small>(optional)</small></span>
              <input value={draft.brand} maxLength={80} onChange={(event) => setDraft({ ...draft, brand: event.target.value })} />
            </label>}
            {report.attributes?.model && <label>
              <span>Model <small>(optional)</small></span>
              <input value={draft.model} maxLength={80} onChange={(event) => setDraft({ ...draft, model: event.target.value })} />
            </label>}
          </div>
          {report.type === "found" && (
            <label>
              <span>Private identifying detail</span>
              <textarea
                value={draft.privateDetails}
                onChange={(event) => setDraft({ ...draft, privateDetails: event.target.value })}
                rows={3}
                maxLength={1000}
              />
              <small>Keep a clue that authorised reviewers can use to verify a claim.</small>
            </label>
          )}
        </fieldset>
      </section>

      <section className="report-photo-section" aria-label="Report photos">
        <div className="report-photo-heading">
          <span><ImagePlus size={20} aria-hidden="true" /></span>
          <div>
            <h2>Item photos</h2>
            <p>{photoCount} of 3 photos selected</p>
          </div>
        </div>
        {(kept.length > 0 || photos.length > 0) && (
          <div className="upload-preview-grid" aria-label="Saved and selected photos">
            {kept.map((photo, index) => (
              <div key={photo.key || photo.url} className="upload-preview-tile">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt={`Saved photo ${index + 1}`} />
                <div className="upload-preview-foot">
                  <small>Saved {index + 1}</small>
                  <button
                    type="button"
                    className="upload-preview-remove"
                    aria-label={"Remove saved photo " + (index + 1)}
                    disabled={saving || preparing}
                    onClick={() => {
                      setKept((current) => current.filter((item) => item !== photo));
                      setPhotoError("");
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
                {report.type === "lost" && <select disabled={saving || preparing} aria-label={"Kind of saved photo " + (index + 1)} value={photo.kind ?? "actual"}
                  onChange={event => setKept(items => items.map(item => item.url === photo.url ? { ...item, kind: event.target.value as PhotoKind } : item))}>
                  <option value="actual">My actual item</option><option value="reference">Reference image</option>
                </select>}
              </div>
            ))}
            {photos.map((photo, index) => (
              <div key={photo.name + ":" + photo.lastModified} className="upload-preview-tile">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrls[index]} alt={photo.name} />
                <div className="upload-preview-foot">
                  <small title={photo.name}>{photo.name}</small>
                  <button
                    type="button"
                    className="upload-preview-remove"
                    aria-label={"Remove " + photo.name}
                    disabled={saving || preparing}
                    onClick={() => {
                      setPhotos((current) => current.filter((item) => item !== photo));
                      setPhotoError("");
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
                {report.type === "lost" && <>
                  <select required disabled={saving || preparing} aria-label={"Kind of new photo " + (index + 1)} value={kinds.get(photo) ?? ""}
                    onChange={event => setKinds(new Map(kinds).set(photo, event.target.value as PhotoKind))}>
                    <option value="" disabled>What does it show?</option><option value="actual">My actual item</option><option value="reference">Reference image</option>
                  </select>
                  <button type="button" disabled={saving || preparing} onClick={() => setEditingPhoto(photo)}>Edit photo</button>
                </>}
              </div>
            ))}
          </div>
        )}
        {editingPhoto && <LostReportPhotoEditor file={editingPhoto} onCancel={() => setEditingPhoto(null)}
          onRemove={() => { setPhotos(items => items.filter(file => file !== editingPhoto)); setEditingPhoto(null); }}
          onApply={edited => {
            const kind = kinds.get(editingPhoto);
            if (kind) setKinds(new Map(kinds).set(edited, kind));
            setPhotos(items => items.map(file => file === editingPhoto ? edited : file));
            setEditingPhoto(null);
          }} />}
        {draft.category === "Identity card" && <p>Remove or cover names, matric numbers, faces and barcodes before sharing an ID photo.</p>}
        {photoCount < MAX_REPORT_PHOTOS && !editingPhoto && <PhotoSources label="Add replacement photos"
          slots={MAX_REPORT_PHOTOS - photoCount} busy={preparing} disabled={saving} onBusy={setPreparing}
          onSelect={addPhotos} onError={setPhotoError} />}
        {hasActual && (
          <label className="claim-check image-analysis-consent">
            <input
              type="checkbox"
              checked={consent}
              disabled={saving || preparing}
              onChange={(event) => setConsent(event.target.checked)}
            />
            <span>Use actual item photos to look for similar items.</span>
          </label>
        )}
        {privacy.notice}
        {photoError && <p className="workflow-error" role="alert">{photoError}</p>}
      </section>

      {error && <p className="workflow-error" role="alert">{error}</p>}
      <div className="create-footer">
        <button type="submit" className="primary-app-button" disabled={privacy.blocked || saving || preparing || !dirty || Boolean(editingPhoto)}>
          {saving ? "Saving changes…" : "Save changes"}
          <RefreshCw size={16} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
