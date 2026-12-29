import { noticedMissing } from "@/lib/report-mapping";
import { ReportDescriptionAssistant } from "./report-description-assistant";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, PackageOpen } from "lucide-react";
import { appendReportPhotos } from "@/lib/report-photo-validation";
import { clearReportDraft, newReportDraft, restoreReportDraft, saveReportDraft, type ReportDraft } from "@/lib/report-draft";
import { DraftConnectionNote } from "./draft-connection-note";
import type { ItemCategory, ItemReport } from "@/lib/types";
import { CampusLocationField } from "./campus-location-field";
import { CompactHeader } from "./campusfind-ui";
import { categories } from "./report-ui";
import type { CreateViewProps, DuplicateReport } from "./report-create-view";
import { FoundCamera } from "./found-camera";
import { VisionPhotoAssistant } from "./vision-photo-assistant";
import { LostReportMedia, type LostPhoto } from "./lost-report-media";
import { LostReportPhotoEditor } from "./lost-report-photo-editor";
import { usePhotoPrivacy } from "./use-photo-privacy";
import { usePhotoPreviews } from "./use-photo-previews";
import "./lost-report-wizard.css";
import { ReportSuggestions } from "@/components/report-suggestions";

const stages = ["Photo", "Category", "Description", "Place and time", "Review"];
const headings = ["Add a photo of your item", "What kind of item is it?", "What did you lose?", "Where and when did you last have it?", "Review your lost report"];
const cues: Record<ItemCategory, string> = {
  "Identity card": "Describe the type of card or its holder. Keep names and numbers private.",
  Wallet: "What colour, material or shape would a finder recognise?",
  Electronics: "Do you remember the brand, model or case colour?",
  Bag: "What colour or style is the bag?",
  Keys: "What does the keyring look like?",
  Books: "Do you remember the book title or its cover?",
  Other: "Which visible features could help someone recognise it?",
};
const unknownDetails = "No other visible details recalled.";

function makeLostReport(draft: ReportDraft, photos: LostPhoto[]): ItemReport {
  const attributes = {
    ...(draft.colour.trim() && { colour: draft.colour.trim() }),
    ...(draft.brand.trim() && { brand: draft.brand.trim() }),
    ...(draft.model.trim() && { model: draft.model.trim() }),
  };
  const displayDate = draft.date && !draft.dateUnknown && Number.isFinite(Date.parse(draft.date))
    ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(draft.date))
    : "Date unknown";
  return {
    id: "report-" + draft.submissionId, type: "lost", category: draft.category || "Other",
    title: draft.title.trim(), description: draft.detailsUnknown ? unknownDetails : draft.description.trim(),
    attributes, date: displayDate,
    location: draft.locationUnknown ? "Location unknown" : draft.location.trim(),
    locationUnknown: draft.locationUnknown, noticedAt: draft.noticedAt.trim() || undefined,
    latitude: draft.locationUnknown ? undefined : draft.latitude,
    longitude: draft.locationUnknown ? undefined : draft.longitude,
    timeWindow: draft.timeWindow || undefined,
    photoKinds: photos.map(photo => photo.kind === "reference" ? "reference" : "actual"),
    reporter: "You", status: "open", accent: "#edf3ec",
    initials: draft.title.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase(),
  };
}

function stepError(step: number, draft: ReportDraft, selected: LostPhoto[], includeIdPhotos: boolean) {
  if (step === 1) {
    if (!selected.length && draft.photoChoice !== "none") return "Choose a photo or select “I don’t have a photo”.";
    if ((draft.category !== "Identity card" || includeIdPhotos) && selected.some(photo => !photo.kind)) return "Choose the photo type for each image.";
  }
  if (step === 2 && !draft.category) return "Choose an item category.";
  if (step === 3) {
    if (draft.title.trim().length < 3) return "Give your item a name of at least three characters.";
    if (!draft.detailsUnknown && draft.description.trim().length < 10) return "Describe a visible feature in at least ten characters, or choose “I’m not sure”.";
  }
  if (step === 4) {
    if (!draft.locationUnknown && draft.location.trim().length < 2) return "Enter a campus place or choose “I’m not sure where”.";
    if (draft.noticedAt.trim().length === 1) return "Use at least two characters for the place you noticed the loss.";
    if (!draft.dateUnknown && (!draft.date || !Number.isFinite(Date.parse(draft.date)))) return "Choose a date or select “I’m not sure which day”.";
  }
  return "";
}

export function LostReportWizard({ accountId, waiting, prefill, onBack, onPublish, publishLabel, onCheckDuplicates, onEditExisting, openCamera }: CreateViewProps & { openCamera?: boolean }) {
  const [initial] = useState(() => restoreReportDraft(accountId, "lost", prefill));
  const [draft, setDraft] = useState(initial.draft);
  const [camera, setCamera] = useState(Boolean(openCamera && !initial.restored && initial.draft.step === 1));
  const latestDraft = useRef(initial.draft);
  const suggested = useRef(new Set<"title" | "category" | "description" | "colour">());
  const [restored, setRestored] = useState(initial.restored);
  const [photos, setPhotos] = useState<LostPhoto[]>([]);
  const [activePhoto, setActivePhoto] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const [editPhoto, setEditPhoto] = useState<number | null>(null);
  const [includeIdPhotos, setIncludeIdPhotos] = useState(false);
  const [consent, setConsent] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [pending, setPending] = useState<"checking" | "publishing" | null>(null);
  const busy = pending !== null;
  const [progress, setProgress] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateReport[]>([]);
  const [checkFailed, setCheckFailed] = useState(false);
  const posting = useRef(false);
  const retrySubmission = useRef(false);
  const owner = useRef(accountId);
  const heading = useRef<HTMLHeadingElement>(null);
  const files = useMemo(() => photos.map(photo => photo.file), [photos]);
  const urls = usePhotoPreviews(files);
  const privacy = usePhotoPrivacy(files);
  const sharingPhotos = draft.category !== "Identity card" || includeIdPhotos;
  const publicPhotos = sharingPhotos ? photos : [];
  const step = draft.step;
  const report = makeLostReport(draft, publicPhotos);

  useEffect(() => {
    if (owner.current === accountId) return;
    try {
      saveReportDraft(accountId, draft);
      clearReportDraft(owner.current, "lost", draft.submissionId);
      owner.current = accountId;
    } catch { /* A failed transfer keeps the original draft for another attempt. */ }
  }, [accountId, draft]);

  useEffect(() => { heading.current?.focus(); }, [step, editPhoto]);

  function change(fields: Partial<ReportDraft>) {
    for (const key of suggested.current) if (key in fields) suggested.current.delete(key);
    const next = { ...latestDraft.current, ...fields };
    latestDraft.current = next;
    setDraft(next);
    try {
      saveReportDraft(accountId, next);
      setStorageError(false);
    } catch { setStorageError(true); }
    setError("");
    setDuplicates([]);
    setCheckFailed(false);
  }

  function clearPhotoSuggestions() {
    if (suggested.current.size) change(Object.fromEntries([...suggested.current].map(key => [key, ""])));
  }

  function go(next: number) {
    change({ step: next });
  }

  function advance() {
    if (preparing) return;
    const missing = photos.findIndex(photo => !photo.kind);
    if (step === 1 && missing >= 0 && sharingPhotos) setActivePhoto(missing);
    const message = stepError(step, draft, photos, includeIdPhotos);
    if (message) { setError(message); return; }
    go(editing ? 5 : step + 1);
    setEditing(false);
  }

  function startFresh() {
    retrySubmission.current = false;
    clearReportDraft(accountId, "lost", draft.submissionId);
    setRestored(false);
    setActivePhoto(0);
    setPhotos([]);
    setConsent(false);
    setIncludeIdPhotos(false);
    setEditing(false);
    change(newReportDraft("lost"));
  }

  function selectPhotos(selected: File[]) {
    if (!selected.length) return;
    setCamera(false);
    const result = appendReportPhotos(files, selected);
    if (result.error) { setError(result.error); return; }
    if (result.photos.length === photos.length) { setError("That photo is already in this report."); return; }
    setActivePhoto(photos.length);
    setPhotos(result.photos.map(file => photos.find(photo => photo.file === file) || { file, kind: "" }));
    setIncludeIdPhotos(false);
    change({ photoChoice: "photos" });
  }

  function removePhoto(index: number) {
    if (index === 0) clearPhotoSuggestions();
    const remaining = photos.filter((_, position) => index !== position);
    setActivePhoto(Math.max(0, index - 1));
    setPhotos(remaining);
    if (!remaining.length) { setConsent(false); setIncludeIdPhotos(false); }
    change({ photoChoice: remaining.length ? "photos" : "" });
    setEditPhoto(null);
  }

  function chooseCategory(category: ItemCategory) {
    if (category !== draft.category) {
      setIncludeIdPhotos(false);
      change({ category });
    }
  }

  async function publish(confirmed = false) {
    if ((publicPhotos.length && privacy.blocked) || posting.current || waiting || navigator.onLine === false) return;
    for (const stage of [1, 2, 3, 4]) {
      const message = stepError(stage, draft, photos, includeIdPhotos);
      if (message) { setEditing(true); go(stage); setError(message); return; }
    }
    posting.current = true;
    setProgress("");
    setPending("checking");
    setError("");
    try {
      if (onCheckDuplicates && draft.category && !confirmed && !retrySubmission.current) {
        try {
          const similar = await onCheckDuplicates(draft.category, draft.title.trim());
          setCheckFailed(false);
          if (similar.length) { setDuplicates(similar); return; }
        } catch { setCheckFailed(true); return; }
      }
      const date = draft.dateUnknown ? null : new Date(draft.date).toISOString();
      setPending("publishing");
      retrySubmission.current = true;
      const result = await onPublish(report, date, "", publicPhotos.map(photo => photo.file),
        consent && publicPhotos.some(photo => photo.kind === "actual"), draft.submissionId, setProgress, draft.belongingId);
      if (result !== false) clearReportDraft(accountId, "lost", draft.submissionId);
      else { retrySubmission.current = false; setDuplicates([]); setCheckFailed(false); }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Your report could not be published. Try again.");
    } finally { posting.current = false; setPending(null); }
  }

  const back = () => {
    if (editPhoto !== null) { setEditPhoto(null); return; }
    if (editing) { setEditing(false); go(5); }
    else if (step === 1) onBack();
    else go(step - 1);
  };

  return <main className="mobile-page create-page lost-wizard">
    <CompactHeader title="Lost report" onBack={back} backDisabled={busy || preparing} />
    <aside className="lost-stage-indicator" aria-label="Report progress">
      <span className="lost-count">Step {step} of 5 · {stages[step - 1]}</span>
      <div className="lost-progress-bars" aria-hidden="true">{stages.map((stage, index) => <i key={stage} data-complete={index < step} />)}</div>

    </aside>
    {restored && <div className="draft-note"><p><strong>Draft restored.</strong> Your public report details have been recovered.
      {initial.draft.photoChoice === "photos" && " Reselect your photos to include them."}</p>
      <button type="button" disabled={busy || preparing} onClick={startFresh}>Start fresh</button></div>}
    {storageError && <p className="workflow-note" role="status">Your browser could not save this draft. Keep this tab open.</p>}
    <DraftConnectionNote waiting={waiting} saved={!storageError && !!draft.photoChoice}
      volatile={storageError || !!photos.length || draft.latitude !== undefined} />
    {editPhoto !== null && photos[editPhoto]
      ? <LostReportPhotoEditor file={photos[editPhoto].file} onCancel={() => setEditPhoto(null)} onRemove={() => removePhoto(editPhoto)}
          onApply={file => {
            if (editPhoto === 0) clearPhotoSuggestions();
            setPhotos(photos.map((photo, index) => index === editPhoto ? { ...photo, file } : photo));
            setIncludeIdPhotos(false);
            setEditPhoto(null);
          }} />
      : <form noValidate onSubmit={event => { event.preventDefault(); if (step < 5) advance(); }}>
        <section className="create-step lost-step">
          <h2 ref={heading} tabIndex={-1}>{headings[step - 1]}</h2>
          {step === 1 && camera && <FoundCamera onSkip={photos.length ? undefined : () => { setCamera(false); change({ photoChoice: "none", step: editing ? 5 : 2 }); }} onGallery={() => document.getElementById("lost-report-gallery")?.click()}
            onCapture={file => selectPhotos([file])} onCancel={() => setCamera(false)}
            onError={message => { setCamera(false); setError(message); }} />}
          {step === 1 && <LostReportMedia camera={camera} onCamera={() => setCamera(true)} photos={photos} urls={urls} noPhoto={draft.photoChoice === "none"}
            identityCard={draft.category === "Identity card"} includeIdPhotos={includeIdPhotos} consent={consent}
            active={activePhoto} onActive={setActivePhoto} preparing={preparing} onBusy={setPreparing} onError={setError}
            onCover={() => {
              if (activePhoto !== 0) clearPhotoSuggestions();
              setPhotos([photos[activePhoto], ...photos.filter((_, index) => index !== activePhoto)]);
              setActivePhoto(0);
            }}
            onSelect={selectPhotos} onNone={() => { setCamera(false); change({ photoChoice: "none" }); }}
            onKind={(index, kind) => { if (index === 0 && kind !== "actual") clearPhotoSuggestions(); setPhotos(photos.map((photo, i) => index === i ? { ...photo, kind } : photo)); setError(""); }}
            onEdit={setEditPhoto} onRemove={removePhoto} onIncludeIdPhotos={v => { setIncludeIdPhotos(v); setError(""); }} onConsent={setConsent} />}
          {step === 1 && !camera && privacy.notice}
          {step === 1 && privacy.allowAI && accountId !== "guest" && !camera && photos[0]?.kind === "actual" && urls[0] && draft.category !== "Identity card" &&
            <VisionPhotoAssistant key={urls[0]} url={urls[0]} type="lost" onAccept={hint => {
              if (draft.category && draft.category !== hint.category) {
                setError("The suggested category differs from your selection. Check the item details manually.");
                return;
              }
              const fields = {
                ...(!draft.title && hint.title && { title: hint.title }),
                ...(!draft.category && hint.category && { category: hint.category }),
                ...(!draft.description && !draft.detailsUnknown && hint.description && { description: hint.description }),
                ...(!draft.colour && hint.colour && { colour: hint.colour }),
              };
              change(fields);
              for (const key of ["title", "category", "description", "colour"] as const) if (key in fields) suggested.current.add(key);
            }} />}
          {step === 2 && <div className="lost-fields">
            <div className="lost-categories" role="group" aria-label="Item category">
              {categories.map(({ label, icon: Icon }) => label === "All" ? null : <button key={label} type="button"
                className="lost-choice" aria-pressed={draft.category === label} onClick={() => chooseCategory(label)}>
                <Icon size={21} aria-hidden="true" />{label}</button>)}
            </div>
            {draft.category === "Identity card" && <p>Your ID report is text-only by default. You can include a photo after checking it for personal information.</p>}
          </div>}
          {step === 3 && <div className="mobile-form lost-fields">
            <label><span>Item name</span><input value={draft.title} maxLength={100} required placeholder="Black Casio calculator"
              onChange={e => change({ title: e.target.value })} /></label>
            <label><span>Visible details</span><small>{cues[draft.category || "Other"]}</small>
              <textarea rows={3} maxLength={1000} disabled={draft.detailsUnknown} value={draft.description}
                onChange={e => change({ description: e.target.value })} /></label>
            <label className="lost-check"><input type="checkbox" checked={draft.detailsUnknown}
              onChange={e => change({ detailsUnknown: e.target.checked })} />I’m not sure of any other visible details</label>
            <details><summary>Colour, brand or model (optional)</summary><div className="attribute-fields">
              {(["colour", "brand", "model"] as const).map(field => <label key={field}><span>{field[0].toUpperCase() + field.slice(1)}</span>
                <input value={draft[field]} maxLength={field === "colour" ? 50 : 80} onChange={e => change({ [field]: e.target.value })} /></label>)}
            </div></details>
            <ReportDescriptionAssistant accountId={accountId} type="lost" category={draft.category} title={draft.title}
        description={draft.description} colour={draft.colour} brand={draft.brand} model={draft.model} onUse={description => change({ description, detailsUnknown: false })} />
            <p>Save a hidden mark or serial number for your private claim.</p>
          </div>}
          {step === 4 && <div className="mobile-form lost-fields">
            {!draft.locationUnknown && <CampusLocationField label="Last seen at" value={{ label: draft.location, latitude: draft.latitude, longitude: draft.longitude }}
              onChange={place => change({ location: place.label, latitude: place.latitude, longitude: place.longitude })} />}
            <label className="lost-check"><input type="checkbox" checked={draft.locationUnknown}
              onChange={e => change({ locationUnknown: e.target.checked })} />I’m not sure where</label>
            <label><span>Where did you notice it was missing? (optional)</span>
              <input value={draft.noticedAt} maxLength={150} placeholder="e.g. Zik Hall" onChange={e => change({ noticedAt: e.target.value })} /></label>
            {!draft.dateUnknown && <label><span>Last-seen date</span><input type="date" value={draft.date}
              onChange={e => change({ date: e.target.value })} /></label>}
            <label className="lost-check"><input type="checkbox" checked={draft.dateUnknown}
              onChange={e => change({ dateUnknown: e.target.checked })} />I’m not sure which day</label>
            <label><span>Approximate time (optional)</span>
              <select value={draft.timeWindow} onChange={e => change({ timeWindow: e.target.value as ReportDraft["timeWindow"] })}>
                <option value="">I’m not sure</option>
                {["morning", "afternoon", "evening", "night"].map(time => <option key={time} value={time}>{time[0].toUpperCase() + time.slice(1)}</option>)}
              </select></label>
          </div>}
          {step === 5 && <>
            {sharingPhotos && privacy.notice}
            <h3 className="lost-preview-label">Public preview</h3>
            <ReportSuggestions draft={draft} waiting={waiting} />
            <article className="lost-preview">
              <span className="report-kind lost">Lost</span>
              {publicPhotos.length > 0 ? <div className="lost-preview-photos">{publicPhotos.map((photo, i) => <figure key={i}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={urls[i]} alt={`Photo ${i + 1} of ${report.title}`} />
                {photo.kind === "reference" && <figcaption>Reference image</figcaption>}
              </figure>)}</div> : <PackageOpen size={30} aria-hidden="true" />}
              <h3>{report.title}</h3><p>{report.description}</p>
              <p>{[report.category, draft.colour, draft.brand, draft.model].filter(Boolean).join(" · ")}</p>
              <p>{draft.locationUnknown ? "Last-seen location unknown" : `Last seen at ${report.location}`}
                {report.noticedAt && <><br />{noticedMissing(report.noticedAt)}</>}</p>
              <p>{[report.date, report.timeWindow].filter(Boolean).join(" · ")}</p>
            </article>
            <div className="lost-actions">{stages.slice(0, 4).map((stage, i) => <button type="button" key={stage} disabled={busy}
              onClick={() => { setEditing(true); go(i + 1); }}>Edit {stage.toLowerCase()}</button>)}</div>
            {draft.category === "Identity card" && photos.length > 0 && !sharingPhotos &&
              <p>Your photos are excluded from this public ID report. Use Edit photo to check them before sharing.</p>}
            {(duplicates.length > 0 || checkFailed) && <div className="lost-duplicates" role="status">
              <h3>{checkFailed ? "Couldn’t check your open reports" : "A similar report is already open"}</h3>
              {duplicates.map(existing => <div key={existing.id}><strong>{existing.title}</strong><p>{existing.location} · {existing.date}</p>
                {onEditExisting && <button type="button" disabled={busy} onClick={() => onEditExisting(existing.id)}>Update this report</button>}</div>)}
              {checkFailed && <button type="button" disabled={busy} onClick={() => void publish()}>Retry check</button>}
            </div>}
          </>}
          {error && <p className="workflow-error" role="alert">{error}</p>}
          {busy && <p className="workflow-note" role="status">
            {pending === "checking" ? "Checking your open reports…" : progress || "Publishing your lost report…"}
          </p>}
        </section>
        <div className="create-footer">
          {step < 5 ? <button key="continue" disabled={preparing} type="submit" className="primary-app-button">
            {editing ? "Save and return to review" : step === 4 ? "Review lost report" : "Continue"} <ArrowRight size={18} /></button>
            : <button key="publish" type="button" className="primary-app-button" disabled={busy || waiting || (sharingPhotos && privacy.blocked)}
              onClick={() => void publish(duplicates.length > 0 || checkFailed)}>
              {busy ? (pending === "checking" ? "Checking…" : "Publishing…") : waiting ? "Waiting for connection" : duplicates.length ? "Report another item" :
                checkFailed ? "Publish anyway" : publishLabel || "Publish lost report"} <ArrowRight size={18} /></button>}
        </div>
      </form>}
  </main>;
}
