import { ReportDescriptionAssistant } from "./report-description-assistant";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, MapPin, ShieldCheck } from "lucide-react";
import { clearReportDraft, newReportDraft, restoreReportDraft, saveReportDraft, type ReportDraft } from "@/lib/report-draft";
import type { ItemCategory, ItemReport } from "@/lib/types";
import type { PhotoSuggestion } from "@/lib/found-photo";
import { VisionPhotoAssistant } from "./vision-photo-assistant";
import { PhotoAssistant } from "./photo-assistant";
import { DraftConnectionNote } from "./draft-connection-note";
import { CampusLocationField } from "./campus-location-field";
import { CompactHeader } from "./campusfind-ui";
import { FoundReportPhotos, type PhotoTool } from "./found-report-photos";
import type { CreateViewProps, DuplicateReport } from "./report-create-view";
import { ReportSuggestions } from "./report-suggestions";
import { categories } from "./report-ui";
import { usePhotoPrivacy } from "./use-photo-privacy";
import { usePhotoPreviews } from "./use-photo-previews";
import styles from "./found-report.module.css";

const steps = ["Photo", "Details", "Review"] as const;
const campusDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Lagos" });

function detailsError(draft: ReportDraft) {
  if (draft.location.trim().length < 2) return "Enter the campus location where you found the item.";
  if (!draft.date || !Number.isFinite(Date.parse(draft.date)) || draft.date > campusDate.format()) return "Choose today or an earlier date.";
  if (draft.title.trim().length < 3) return "Give the item a name of at least three characters.";
  if (!draft.category) return "Choose an item category.";
  if (draft.description.trim().length < 10) return "Describe a visible feature in at least 10 characters.";
  if (draft.privateDetails.trim().length < 10) return "Add a private identifying detail of at least 10 characters.";
  return "";
}

export function FoundReportForm({ accountId, waiting, prefill, onBack, onPublish, publishLabel, onCheckDuplicates, onEditExisting, openCamera }: CreateViewProps & { openCamera: boolean }) {
  // Responding to a specific lost item must never repurpose another item's draft.
  const [initial] = useState(() => prefill?.openCamera
    ? { draft: newReportDraft("found", prefill), restored: false }
    : restoreReportDraft(accountId, "found", prefill));
  const [draft, updateDraft] = useState(() => ({ ...initial.draft, date: initial.draft.date || campusDate.format() }));
  const [step, setStep] = useState(initial.restored && draft.photoChoice === "none" ? 2 : 1);
  const [tool, setTool] = useState<PhotoTool>(openCamera && !initial.restored ? "camera" : null);
  const [restored, setRestored] = useState(initial.restored);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [photos, setPhotos] = useState<File[]>([]);
  const photoUrls = usePhotoPreviews(photos);
  const privacy = usePhotoPrivacy(photos);
  const [includeIdPhotos, setIncludeIdPhotos] = useState(false);
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateReport[]>([]);
  const [checkFailed, setCheckFailed] = useState(false);
  const retrySubmission = useRef(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const owner = useRef(accountId);
  const posting = useRef(false);
  const suggested = useRef<Partial<PhotoSuggestion>>({});
  const isId = draft.category === "Identity card";
  const visiblePhotos = isId && !includeIdPhotos ? [] : photos;

  useEffect(() => {
    if (owner.current === accountId) return;
    if (!restored && !draft.photoChoice) {
      owner.current = accountId;
      return;
    }
    try {
      saveReportDraft(accountId, draft);
      clearReportDraft(owner.current, "found", draft.submissionId);
      owner.current = accountId;
    } catch { /* Leave the original draft available when storage is blocked. */ }
  }, [accountId, draft, restored]);

  useEffect(() => {
    if (tool !== "editor") heading.current?.focus();
  }, [step, tool]);

  function change(fields: Partial<ReportDraft>) {
    for (const key of ["title", "colour", "category", "description"] as const) {
      if (key in fields) delete suggested.current[key];
    }
    const next = { ...draft, ...fields };
    setDuplicates([]);
    setCheckFailed(false);
    retrySubmission.current = false;
    updateDraft(next);
    setError("");
    try { saveReportDraft(accountId, next); setStorageAvailable(true); }
    catch { setStorageAvailable(false); }
  }

  function changePhotos(next: File[]) {
    const reset = next[0] !== photos[0] ? Object.fromEntries(Object.keys(suggested.current).map(key => [key, ""])) : {};
    change({ ...reset, photoChoice: next.length ? "photos" : "" });
    setPhotos(next);
    setIncludeIdPhotos(false);
    setConsent(false);
  }

  function acceptDetails(hint: PhotoSuggestion) {
    const compatible = (!draft.category || draft.category === hint.category) &&
      (!draft.colour || draft.colour.toLowerCase() === hint.colour.toLowerCase());
    const fields = {
      ...(!draft.colour && { colour: hint.colour }),
      ...(!draft.category && hint.category && { category: hint.category }),
      ...(compatible && !draft.title && hint.title && { title: hint.title }),
      ...(compatible && !draft.description && hint.description && { description: hint.description }),
    };
    change({ ...fields, photoChoice: "photos" });
    Object.assign(suggested.current, fields);
    go(2);
  }

  function go(next: number) {
    setTool(null);
    setError("");
    setStep(next);
  }

  function back() {
    if (tool) setTool(null);
    else if (step > 1) go(step - 1);
    else onBack();
  }

  function startFresh() {
    clearReportDraft(accountId, "found", draft.submissionId);
    updateDraft({ ...newReportDraft("found", prefill), date: campusDate.format() });
    suggested.current = {};
    setPhotos([]);
    setConsent(false);
    setIncludeIdPhotos(false);
    setRestored(false);
    go(1);
  }

  function review(event: FormEvent) {
    event.preventDefault();
    const message = detailsError(draft);
    if (message) { setError(message); return; }
    go(3);
  }

  async function publish(confirmed = false) {
    if ((visiblePhotos.length && privacy.blocked) || posting.current || waiting || navigator.onLine === false || !draft.category) return;
    posting.current = true;
    setSubmitting(true);
    setProgress("");
    setError("");
    const report: ItemReport = {
      id: "report-" + draft.submissionId, type: "found", title: draft.title.trim(), category: draft.category,
      description: draft.description.trim(),
      attributes: {
        ...(draft.colour.trim() && { colour: draft.colour.trim() }),
        ...(draft.brand.trim() && { brand: draft.brand.trim() }),
        ...(draft.model.trim() && { model: draft.model.trim() }),
      },
      location: draft.location.trim(), latitude: draft.latitude, longitude: draft.longitude,
      date: new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(draft.date)),
      photoKinds: visiblePhotos.map(() => "actual"), reporter: "You", status: "open", accent: "#e6f7ee",
      initials: draft.title.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase(),
    };
    try {
      if (onCheckDuplicates && !confirmed && !retrySubmission.current) {
        setProgress("Checking your open reports…");
        try {
          const similar = await onCheckDuplicates(draft.category, report.title, "found");
          setCheckFailed(false);
          if (similar.length) { setDuplicates(similar); return; }
        } catch { setCheckFailed(true); return; }
      }
      retrySubmission.current = true;
      const published = await onPublish(report, new Date(draft.date).toISOString(), draft.privateDetails.trim(),
        visiblePhotos, visiblePhotos.length > 0 && consent, draft.submissionId, setProgress);
      if (published !== false) clearReportDraft(accountId, "found", draft.submissionId);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The report could not be saved. Please try again.");
    } finally {
      posting.current = false;
      setSubmitting(false);
    }
  }

  return <main className={"mobile-page create-page " + styles.found}>
    <CompactHeader title="Found report" onBack={back} backDisabled={submitting} />
    <div className="step-progress">
      <span>Step {step} of {steps.length} · {steps[step - 1]}</span>
      <div aria-hidden>{steps.map((name, index) => <i key={name} className={index < step ? "active" : ""} />)}</div>
    </div>
    {restored && !tool && <div className="draft-note">
      <p><strong>Draft restored.</strong> Add any photos, private clues or map pin again.</p>
      <button type="button" disabled={submitting} onClick={startFresh}>Start fresh</button>
    </div>}
    {!storageAvailable && <p className="workflow-note" role="status">Keep this tab open. Your browser could not save this draft.</p>}
    <DraftConnectionNote waiting={waiting} saved={storageAvailable && !!draft.photoChoice}
      volatile={!storageAvailable || !!photos.length || !!draft.privateDetails || draft.latitude !== undefined} />
    {tool !== "editor" && <h2 tabIndex={-1} ref={heading}>{step === 1
      ? tool === "camera" || !photos.length ? "Photograph the item" : "Check your photos"
      : step === 2 ? "What did you find?" : "Review your report"}</h2>}

    {step === 1 && <FoundReportPhotos photos={photos} previews={photoUrls} tool={tool} onTool={setTool} onPhotos={changePhotos}
      onNext={() => { change({ photoChoice: photos.length ? "photos" : "none" }); go(2); }}>
      {!tool && privacy.notice}
      {privacy.allowAI && accountId !== "guest" && photoUrls[0] && !isId && <VisionPhotoAssistant key={"vision-" + photoUrls[0]} url={photoUrls[0]} type="found" onAccept={acceptDetails} />}
      {photoUrls[0] && <PhotoAssistant key={photoUrls[0]} url={photoUrls[0]} waiting={waiting} date={draft.date} onAccept={acceptDetails} />}
    </FoundReportPhotos>}

    {step === 2 && <form className="mobile-form" onSubmit={review}>
      <CampusLocationField label="Found at" value={{ label: draft.location, latitude: draft.latitude, longitude: draft.longitude }}
        onChange={place => change({ location: place.label, latitude: place.latitude, longitude: place.longitude })} />
      <div className={styles.pair}>
        <label><span>Date</span><input type="date" value={draft.date} max={campusDate.format()} required
          onChange={event => change({ date: event.target.value })} /></label>
        <label><span>Category</span>
          <select value={draft.category} required onChange={event => {
            setIncludeIdPhotos(false);
            setConsent(false);
            change({ category: event.target.value as ItemCategory,
              ...(suggested.current.title && { title: "" }),
              ...(suggested.current.description && { description: "" }) });
          }}>
            <option value="">Choose category</option>
            {categories.filter(item => item.label !== "All").map(item => <option key={item.label}>{item.label}</option>)}
          </select>
        </label>
      </div>
      {isId && photos.length > 0 && <p className="workflow-note">ID photos are hidden by default. You can check them before publishing.</p>}
      <label><span>Item name</span><input value={draft.title} minLength={3} maxLength={100} required placeholder="Black leather wallet"
        onChange={event => change({ title: event.target.value })} /></label>
      <label><span>Public description</span>
        <textarea value={draft.description} minLength={10} maxLength={1000} rows={3} required
          placeholder="Colour, size and visible features. Leave out personal details."
          onChange={event => change({ description: event.target.value })} /></label>
      <details><summary>Colour, brand or model (optional)</summary>
        <div className="attribute-fields">
          {(["colour", "brand", "model"] as const).map(field => <label key={field}><span>{field[0].toUpperCase() + field.slice(1)}</span>
            <input value={draft[field]} maxLength={field === "colour" ? 50 : 80} onChange={event => change({ [field]: event.target.value })} /></label>)}
        </div>
      </details>
      <ReportDescriptionAssistant accountId={accountId} type="found" category={draft.category} title={draft.title}
        description={draft.description} colour={draft.colour} brand={draft.brand} model={draft.model} onUse={description => change({ description })} />
      <label><span>Private identifying detail · reviewer only</span>
        <textarea value={draft.privateDetails} minLength={10} maxLength={1000} rows={2} required
          placeholder="A hidden mark or detail only the owner would know" onChange={event => change({ privateDetails: event.target.value })} />
        <small>Only authorised claim reviewers see this clue.</small>
      </label>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <button type="submit" className="primary-app-button">Review report <ArrowRight size={18} aria-hidden /></button>
    </form>}

    {step === 3 && <section className={styles.review}>
      <article className={styles.summary} aria-label="Public preview">
        <strong>Public preview</strong>
        {visiblePhotos.length > 0 && <div className={styles.gallery}>
          {visiblePhotos.map((_, index) =>
            /* eslint-disable-next-line @next/next/no-img-element */
            <img key={index} src={photoUrls[index]} alt={"Photo " + (index + 1) + " of " + draft.title} />)}
        </div>}
        <h3>{draft.title}</h3>
        <p>{draft.description}</p>
        <p><MapPin size={15} aria-hidden /> {draft.location} · {draft.date}</p>
        <small>{[draft.category, draft.colour, draft.brand, draft.model].filter(Boolean).join(" · ")}</small>
      </article>
      <div className={styles.tools}>
        <button type="button" disabled={submitting} onClick={() => go(1)}>{photos.length ? "Edit photos" : "Add a photo"}</button>
        <button type="button" disabled={submitting} onClick={() => go(2)}>Edit details</button>
      </div>
      {isId && photos.length > 0 && <label className={styles.check}>
        <input type="checkbox" disabled={submitting} checked={includeIdPhotos}
          onChange={event => { setIncludeIdPhotos(event.target.checked); setConsent(false); }} />
        I covered all names, numbers, faces and barcodes. Include these photos in the public ID report.
      </label>}
      {visiblePhotos.length > 0 && privacy.notice}
      {visiblePhotos.length > 0 && <label className={styles.check}>
        <input type="checkbox" disabled={submitting} checked={consent} onChange={event => setConsent(event.target.checked)} />
        Use these photos to look for matching lost reports.
      </label>}
      <div className="privacy-line"><ShieldCheck size={18} aria-hidden />
        <p>Your private clue and contact details stay out of the public report.</p>
      </div>
      <ReportSuggestions draft={draft} waiting={waiting || submitting} />
      {(duplicates.length > 0 || checkFailed) && <div className="lost-duplicates" role="status">
        <strong>{checkFailed ? "Couldn’t check for duplicates." : "Have you already reported this item?"}</strong>
        {duplicates.map(existing => <div key={existing.id}><p>{existing.title} · {existing.location} · {existing.date}</p>
          {onEditExisting && <button type="button" disabled={submitting} onClick={() => onEditExisting(existing.id)}>Update this report</button>}</div>)}
        {checkFailed && <button type="button" disabled={submitting} onClick={() => void publish()}>Retry check</button>}
      </div>}
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <button type="button" className="primary-app-button" disabled={submitting || waiting || (visiblePhotos.length > 0 && privacy.blocked)} onClick={() => void publish(duplicates.length > 0 || checkFailed)}>
        {submitting ? progress || "Publishing…" : waiting ? "Waiting for connection" : duplicates.length ? "Report another item" : checkFailed ? "Publish anyway" : publishLabel || "Publish report"}
        <ArrowRight size={18} aria-hidden />
      </button>
    </section>}
  </main>;
}
