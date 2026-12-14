import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ImagePlus,
  MapPin,
  PackageCheck,
  PackageOpen,
  ShieldCheck,
  X,
} from "lucide-react";
import { appendReportPhotos, REPORT_PHOTO_ACCEPT } from "@/lib/report-photo-validation";
import { ReportSuggestions } from "@/components/report-suggestions";
import { clearReportDraft, newReportDraft, restoreReportDraft, saveReportDraft } from "@/lib/report-draft";
import type { CreatePrefill, ItemCategory, ItemReport, ReportType } from "@/lib/types";
import { CompactHeader } from "@/components/campusfind-ui";
import { categories } from "@/components/report-ui";
import { CampusLocationField } from "@/components/campus-location-field";
import { LostReportWizard } from "./lost-report-wizard";

export { usePhotoPreviews } from "./use-photo-previews";
import { usePhotoPreviews } from "./use-photo-previews";

export interface CreateViewProps {
  accountId: string;
  waiting: boolean;
  initialType: ReportType;
  prefill?: CreatePrefill | null;
  onBack: () => void;
  onPublish: (report: ItemReport, happenedAt: string | null, privateDetails: string, photos: File[], consentImageAnalysis: boolean, submissionId: string, onProgress?: (message: string) => void, belongingId?: string) => Promise<void | false>;
  onBrowseSimilar: (type: ReportType) => void;
  onEditExisting?: (id: string) => void;
  onCheckDuplicates?: (category: ItemCategory, title: string) => Promise<ItemReport[]>;
  publishLabel?: string;
}

export function CreateView(props: CreateViewProps) {
  const [selected, select] = useState(props.prefill?.type ?? props.initialType);
  const [choosing, setChoosing] = useState(!props.prefill?.skipTypeStep);
  const back = props.prefill?.skipTypeStep ? props.onBack : () => setChoosing(true);
  if (choosing) return (
    <main className="mobile-page create-page report-start">
      <CompactHeader title="New report" onBack={props.onBack} />
      <section className="create-step"><h1>What happened?</h1>
        <div className="report-choice" role="group" aria-label="Report type">
          <button type="button" aria-pressed={selected === "lost"} className={selected === "lost" ? "active" : ""} onClick={() => select("lost")}>
            <span><PackageOpen size={25} /></span><b>I lost an item</b><CheckCircle2 size={18} />
          </button>
          <button type="button" aria-pressed={selected === "found"} className={selected === "found" ? "active found" : ""} onClick={() => select("found")}>
            <span><PackageCheck size={25} /></span><b>I found an item</b><CheckCircle2 size={18} />
          </button>
        </div>
      </section>
      <div className="create-footer"><button type="button" className="primary-app-button" onClick={() => setChoosing(false)}>Continue <ArrowRight size={18} /></button>
        <button type="button" className="secondary-app-button" onClick={() => props.onBrowseSimilar(selected === "lost" ? "found" : "lost")}>{selected === "lost" ? "Check found items first" : "Check lost reports first"}</button></div>
    </main>
  );
  return selected === "lost"
    ? <LostReportWizard {...props} onBack={back} />
    : <FoundReportForm {...props} onBack={back} />;
}

function FoundReportForm({ accountId, waiting, prefill, onBack, onPublish, publishLabel }: CreateViewProps) {
  const [initial] = useState(() => restoreReportDraft(accountId, "found", prefill));
  const [step, setStep] = useState(2);
  const [progress, setProgress] = useState("");
  const [restored, setRestored] = useState(initial.restored);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [photos, setPhotos] = useState<File[]>([]);
  const photoUrls = usePhotoPreviews(photos);
  const [photoError, setPhotoError] = useState("");
  const [consentImageAnalysis, setConsentImageAnalysis] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [draft, updateDraft] = useState(initial.draft);

  function setDraft(next: typeof draft) {
    updateDraft(next);
    try { saveReportDraft(accountId, next); setStorageAvailable(true); }
    catch { setStorageAvailable(false); }
  }

  function startFresh() {
    clearReportDraft(accountId, "found", draft.submissionId);
    setDraft(newReportDraft("found"));
    setPhotos([]);
    setConsentImageAnalysis(false);
    setRestored(false);
    setFormError("");
    setPhotoError("");
    setStep(2);
  }

  function next() {
    if (!draft.title.trim() || !draft.category || !draft.location.trim() || !draft.date || draft.description.trim().length < 10) {
      setFormError("Add an item name, category, date, location and a description of at least 10 characters.");
      return;
    }
    if (draft.type === "found" && draft.privateDetails.trim().length < 10) {
      setFormError("Add a private identifying detail of at least 10 characters. Only authorised reviewers can see it.");
      return;
    }
    setFormError("");
    setStep((value) => Math.min(3, value + 1));
  }

  function selectPhotos(files: FileList | null) {
    const selected = Array.from(files || []);
    if (!selected.length) return;
    const result = appendReportPhotos(photos, selected);
    if (result.error) {
      setPhotoError(result.error);
      return;
    }
    setPhotoError("");
    setPhotos(result.photos);
  }

  function removePhoto(index: number) {
    setPhotoError("");
    setPhotos((items) => {
      const nextItems = items.filter((_, itemIndex) => itemIndex !== index);
      if (!nextItems.length) setConsentImageAnalysis(false);
      return nextItems;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step !== 3 || submitting || waiting) return;
    setSubmitting(true);
    setFormError("");
    const attributes = {
      ...(draft.colour.trim() ? { colour: draft.colour.trim() } : {}),
      ...(draft.brand.trim() ? { brand: draft.brand.trim() } : {}),
      ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
    };
    const report: ItemReport = {
      id: `report-${Date.now()}`,
      type: draft.type,
      title: draft.title,
      category: draft.category || "Other",
      description: draft.description,
      ...(Object.keys(attributes).length ? { attributes } : {}),
      location: draft.location,
      latitude: draft.latitude,
      longitude: draft.longitude,
      date: new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short" }).format(new Date(draft.date)),
      reporter: "Demo Student",
      status: "open",
      accent: draft.type === "found" ? "#e6f7ee" : "#eaf0ff",
      initials: draft.title.split(" ").slice(0, 2).map((word) => word[0]).join("").toUpperCase(),
    };
    try {
      const published = await onPublish(report, new Date(draft.date).toISOString(), draft.privateDetails, photos, consentImageAnalysis, draft.submissionId, setProgress);
      if (published !== false) clearReportDraft(accountId, "found", draft.submissionId);
    } catch (issue) {
      setFormError(issue instanceof Error ? issue.message : "The report could not be saved. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mobile-page create-page">
      <CompactHeader title="Found report" onBack={step > 2 ? () => setStep(2) : onBack} />
      <div className="step-progress">
        <span>Step {step - 1} of 2</span>
        <div>{[2, 3].map((item) => <i key={item} className={item <= step ? "active" : ""} />)}</div>
      </div>

      {restored && (
        <div className="draft-note">
          <p>
            <strong>Your {initial.draft.type} report draft is back.</strong> Check the details and add any photos, private clues or map pin again.
          </p>
          <button type="button" disabled={submitting} onClick={startFresh}>Start fresh</button>
        </div>
      )}
      {!storageAvailable && <p className="workflow-note" role="status">Keep this tab open. Your browser could not save this draft.</p>}

      <form onSubmit={submit}>
        {step === 2 && (
          <>
            <section className="create-step">
              <h1>Item details</h1>
              <p className="step-copy">Include details that would help someone recognise the item on UI campus.</p>

              <div className="mobile-form">
                <label>
                  <span>Item name</span>
                  <input
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                    placeholder="Black leather wallet"
                    required
                  />
                </label>

                <label>
                  <span>Category</span>
                  <select
                    value={draft.category}
                    onChange={(event) => setDraft({ ...draft, category: event.target.value as ItemCategory })}
                    required
                  >
                    <option value="">Choose category</option>
                    {categories.filter((item) => item.label !== "All").map((item) => (
                      <option key={item.label}>{item.label}</option>
                    ))}
                  </select>
                </label>

                <CampusLocationField
                  label={draft.type === "lost" ? "Last seen" : "Found at"}
                  value={{ label: draft.location, latitude: draft.latitude, longitude: draft.longitude }}
                  onChange={(place) => setDraft({ ...draft, location: place.label, latitude: place.latitude, longitude: place.longitude })}
                />

                <label>
                  <span>Date</span>
                  <input
                    type="date"
                    value={draft.date}
                    onChange={(event) => setDraft({ ...draft, date: event.target.value })}
                    required
                  />
                </label>

                <label>
                  <span>Public description</span>
                  <textarea
                    value={draft.description}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    rows={4}
                    placeholder="Colour, size, brand and visible features…"
                    required
                  />
                </label>

                <div className="attribute-fields">
                  <label>
                    <span>Colour <small>(optional)</small></span>
                    <input
                      value={draft.colour}
                      maxLength={50}
                      onChange={(event) => setDraft({ ...draft, colour: event.target.value })}
                      placeholder="e.g. Black"
                    />
                  </label>
                  <label>
                    <span>Brand <small>(optional)</small></span>
                    <input
                      value={draft.brand}
                      maxLength={80}
                      onChange={(event) => setDraft({ ...draft, brand: event.target.value })}
                      placeholder="e.g. Apple, Casio"
                    />
                  </label>
                  <label>
                    <span>Model <small>(optional)</small></span>
                    <input
                      value={draft.model}
                      maxLength={80}
                      onChange={(event) => setDraft({ ...draft, model: event.target.value })}
                      placeholder="e.g. fx-991EX"
                    />
                  </label>
                </div>

                {draft.type === "found" && (
                  <label>
                    <span>Private identifying detail · reviewer only</span>
                    <textarea
                      value={draft.privateDetails}
                      onChange={(event) => setDraft({ ...draft, privateDetails: event.target.value })}
                      rows={3}
                      minLength={10}
                      maxLength={1000}
                      placeholder="A concealed mark, unusual contents or another detail an owner can confirm"
                      required
                    />
                    <small>This stays hidden from public reports and is shown only to authorised claim reviewers.</small>
                  </label>
                )}
              </div>
              {formError && <p className="workflow-error" role="alert">{formError}</p>}
            </section>

            <section className="report-photo-section" aria-labelledby="report-photo-title">
              <div className="report-photo-heading">
                <span><ImagePlus size={20} /></span>
                <div>
                  <h2 id="report-photo-title">Add item photos <small>Optional</small></h2>
                  <p>Clear photos can help identify the item. Avoid showing names, ID numbers or private details.</p>
                </div>
              </div>
              <label className="mobile-upload">
                <input
                  type="file"
                  accept={REPORT_PHOTO_ACCEPT}
                  multiple
                  aria-label="Choose up to three item photos"
                  onChange={(event) => {
                    selectPhotos(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
                <span><ImagePlus size={25} /></span>
                <b>{photos.length ? `${photos.length} ${photos.length === 1 ? "photo" : "photos"} selected` : "Choose item photos"}</b>
                <small>JPG, PNG or WEBP · up to 8 MB each · maximum 3</small>
              </label>
              {photoError && <p className="workflow-error" role="alert">{photoError}</p>}
              {photos.length > 0 && (
                <div className="upload-preview-grid" aria-label="Selected report photos">
                  {photos.map((photo, index) => (
                    <div key={photo.name + "-" + photo.lastModified + "-" + index} className="upload-preview-tile">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photoUrls[index]} alt={photo.name} />
                      <div className="upload-preview-foot">
                        <small title={photo.name}>{photo.name}</small>
                        <button
                          type="button"
                          className="upload-preview-remove"
                          onClick={() => removePhoto(index)}
                          aria-label={"Remove " + photo.name}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {photos.length > 0 && (
                <label className="claim-check image-analysis-consent">
                  <input
                    type="checkbox"
                    checked={consentImageAnalysis}
                    onChange={(event) => setConsentImageAnalysis(event.target.checked)}
                  />
                  <span>Use these photos to look for similar items. Keep names and ID numbers out of the photos.</span>
                </label>
              )}
            </section>
          </>
        )}

        {step === 3 && (
          <section className="create-step">
            <h1>Review your report</h1>
            <ReportSuggestions draft={draft} waiting={waiting} />
            <div className="report-photo-summary">
              <span><ImagePlus size={19} /></span>
              <div>
                <b>Item photos</b>
                <small>
                  {photos.length
                    ? `${photos.length} photo${photos.length === 1 ? "" : "s"} ready for secure upload`
                    : "No photos added · optional"}
                </small>
              </div>
              <button type="button" onClick={() => setStep(2)}>Edit</button>
            </div>
            {photos.length > 0 && (
              <div className="upload-preview-grid" style={{ marginTop: 12 }} aria-label="Photos ready to upload">
                {photos.map((photo, index) => (
                  <div key={photo.name + "-" + index} className="upload-preview-tile">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrls[index]} alt={photo.name} />
                  </div>
                ))}
              </div>
            )}
            <div className="publish-summary">
              <span className={"report-kind " + draft.type}>{draft.type}</span>
              <h3>{draft.title}</h3>
              <p><MapPin size={13} />{draft.location}</p>
              <small>
                {draft.category} · {draft.date}
                {[draft.colour, draft.brand, draft.model].filter(Boolean).length
                  ? ` · ${[draft.colour, draft.brand, draft.model].filter(Boolean).join(" / ")}`
                  : ""}
              </small>
            </div>
            <div className="privacy-line">
              <ShieldCheck size={18} />
              <p>Your name and contact details will not appear in the public report.</p>
            </div>
            {formError && <p className="workflow-error" role="alert">{formError}</p>}
          </section>
        )}

        <div className="create-footer">
          {step < 3 ? (
            <button
              key="continue"
              type="button"
              className="primary-app-button"
              onClick={(event) => {
                event.preventDefault();
                next();
              }}
            >
              Continue <ArrowRight size={18} />
            </button>
          ) : (
            <button key="publish" type="submit" className="primary-app-button" disabled={submitting || waiting}>
              {submitting ? progress || "Publishing…" : waiting ? "Waiting for connection" : publishLabel || "Publish report"}
              <ArrowRight size={18} />
            </button>
          )}
        </div>
      </form>
    </main>
  );
}
