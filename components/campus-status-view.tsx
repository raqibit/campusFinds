import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Flag, ImagePlus, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { CampusMemberFilter } from "@/components/campus-people-view";
import { Pagination } from "@/components/campusfind-ui";
import { usePhotoPreviews } from "@/components/use-photo-previews";
import {
  deleteCampusStatus, getCampusStatus, listCampusStatuses, publishCampusStatus,
  reactToCampusStatus, releaseUpload, statusPhotoUrl, uploadFile,
  type ApiCampusStatus, type ApiStatusDetail, type StatusMember,
} from "@/lib/api";
import { appendReportPhotos, REPORT_PHOTO_ACCEPT } from "@/lib/report-photo-validation";
import { statusReactions, statusTextLimit, statusTones, type StatusReaction, type StatusTone } from "@/server/src/config/campus-status";
import type { CampusMemberScope } from "@/server/src/config/profile-options";

const tones: Record<StatusTone, string> = { sage: "Sage", sky: "Sky", sand: "Sand" };
const reactions: Record<StatusReaction, { symbol: string; label: string }> = {
  wave: { symbol: "👋", label: "Wave" },
  heart: { symbol: "❤️", label: "Heart" },
  clap: { symbol: "👏", label: "Applaud" },
};
const postedTime = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit" });
const expiresTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function StatusDialog({ children, title, busy, onClose, className = "" }: {
  children: ReactNode;
  title: string;
  busy: boolean;
  onClose: () => void;
  className?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className={`status-dialog ${className}`} ref={dialogRef} aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    {children}
  </dialog>;
}

function StatusComposer({ token, onClose, onPublished }: { token: string; onClose: () => void; onPublished: () => void }) {
  const [body, setBody] = useState("");
  const [tone, setTone] = useState<StatusTone>("sage");
  const [photo, setPhoto] = useState<File>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingLabel, setPendingLabel] = useState("Post status");
  const [submissionId] = useState(() => crypto.randomUUID());
  const upload = useRef<string | null>(null);
  const photos = useMemo(() => photo ? [photo] : [], [photo]);
  const [preview] = usePhotoPreviews(photos);

  function releasePhoto() {
    if (upload.current) void releaseUpload(token, upload.current, "status-media").catch(() => undefined);
    upload.current = null;
  }

  function selectPhoto(file?: File) {
    if (!file) return;
    const selection = appendReportPhotos([], [file]);
    if (selection.error) {
      setError(selection.error);
      return;
    }
    releasePhoto();
    setPhoto(file);
    setError("");
  }

  function closeComposer() {
    releasePhoto();
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!body.trim() && !photo)) return;
    setBusy(true);
    setError("");
    try {
      if (photo && !upload.current) {
        setPendingLabel("Uploading photo…");
        upload.current = (await uploadFile(token, photo, "status-media")).key;
      }
      setPendingLabel("Posting status…");
      await publishCampusStatus(token, { body, tone, submissionId, ...(upload.current && { imageKey: upload.current }) });
      upload.current = null;
      onPublished();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Your status could not be posted.");
    } finally {
      setBusy(false);
      setPendingLabel("Post status");
    }
  }

  return <StatusDialog title="Add status" busy={busy} onClose={closeComposer}>
    <form className="status-compose" onSubmit={submit}>
      <header className="status-dialog-heading"><h2>Add status</h2>
        <button type="button" className="round-icon" aria-label="Close status composer" disabled={busy} onClick={closeComposer}><X size={19} /></button>
      </header>
      <p>Verified campus members can see your update for 24 hours.</p>
      <label htmlFor="status-body">Your update</label>
      <textarea id="status-body" data-tone={tone} maxLength={statusTextLimit} rows={4} value={body}
        placeholder="Share a campus moment or invite people to study…" disabled={busy} onChange={event => setBody(event.target.value)} />
      <small className="status-counter">{body.length} / {statusTextLimit}</small>
      {preview ? <div className="status-photo-preview">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview} alt="Selected status photo" />
        <button type="button" className="secondary-app-button" disabled={busy} onClick={() => { releasePhoto(); setPhoto(undefined); }}>Remove photo</button>
      </div> : <label className="status-attach">
        <input className="sr-only" type="file" accept={REPORT_PHOTO_ACCEPT} disabled={busy} onChange={event => {
          selectPhoto(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }} />
        <ImagePlus size={20} aria-hidden="true" /> Add a photo
      </label>}
      {!preview && <div className="status-tones" role="group" aria-label="Status background">
        {statusTones.map(value => <button type="button" key={value} data-tone={value} aria-pressed={tone === value} disabled={busy}
          onClick={() => setTone(value)}>{tones[value]}</button>)}
      </div>}
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <button type="submit" className="primary-app-button" disabled={busy || (!body.trim() && !photo)}>{pendingLabel}</button>
    </form>
  </StatusDialog>;
}

function MemberButton({ member, onProfile }: { member: StatusMember; onProfile: (id: string) => void }) {
  return member.profileAvailable
    ? <button type="button" className="forum-author-profile" onClick={() => onProfile(member.id)} aria-label={`View campus profile for ${member.name}`}>{member.name}</button>
    : <span>{member.name}</span>;
}

function StatusViewer({ card, token, memberId, previous, next, onMove, onClose, onDeleted, onProfile, onReport, onGroup }: {
  card: ApiCampusStatus; token: string; memberId: string; previous?: string; next?: string;
  onMove: (id: string) => void; onClose: () => void; onDeleted: () => void;
  onProfile: (id: string) => void; onReport: (id: string) => void; onGroup: (id: string) => void;
}) {
  const [detail, setDetail] = useState<ApiStatusDetail>();
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mine = card.author.id === memberId;
  useEffect(() => {
    const controller = new AbortController();
    void getCampusStatus(token, card.id, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setDetail(data);
    }).catch((issue) => {
      if (!controller.signal.aborted) setLoadError(issue instanceof Error ? issue.message : "This status could not be opened.");
    });
    return () => controller.abort();
  }, [card.id, retry, token]);

  async function react(value: StatusReaction) {
    if (busy || !detail) return;
    setBusy(true);
    setActionError("");
    const replacement = detail.myReaction === value ? null : value;
    try {
      await reactToCampusStatus(token, card.id, replacement);
      const counts = { ...detail.reactions };
      if (detail.myReaction) counts[detail.myReaction] = Math.max(0, (counts[detail.myReaction] ?? 1) - 1);
      if (replacement) counts[replacement] = (counts[replacement] ?? 0) + 1;
      setDetail({ ...detail, reactions: counts, myReaction: replacement });
    } catch (issue) {
      setActionError(issue instanceof Error ? issue.message : "Your reaction could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setActionError("");
    try {
      await deleteCampusStatus(token, card.id);
      onDeleted();
    } catch (issue) {
      setActionError(issue instanceof Error ? issue.message : "This status could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  const people = detail?.recentReactions ?? [];
  return <StatusDialog title={`Status from ${card.author.name}`} busy={busy} onClose={onClose} className="status-viewer">
    <div className="status-dialog-heading">
      <div className="status-viewer-author">
        <span className="status-initial" aria-hidden="true">{card.author.name.charAt(0).toUpperCase()}</span>
        <div><strong>{mine ? "Your status" : <MemberButton member={detail?.author ?? card.author} onProfile={onProfile} />}</strong>
          <time dateTime={card.expiresAt}>Visible until {expiresTime.format(new Date(card.expiresAt))}</time></div>
      </div>
      <button type="button" className="round-icon" aria-label="Close status" disabled={busy} onClick={onClose}><X size={19} /></button>
    </div>
    {loadError ? <div className="workflow-note"><p role="alert">{loadError}</p><button type="button" className="secondary-app-button" onClick={() => { setLoadError(""); setRetry(value => value + 1); }}>Retry</button></div>
      : !detail ? <p role="status">Opening status…</p>
      : <>
        <div className="status-story" data-tone={detail.tone} data-photo={detail.hasPhoto}>
          {detail.hasPhoto && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={statusPhotoUrl(card.id)} alt={detail.body ? "" : `Status photo shared by ${card.author.name}`} />
          )}
          {detail.body && <p>{detail.body}</p>}
        </div>
        {detail.studyGroupId && <button type="button" className="secondary-app-button status-group-link" onClick={() => onGroup(detail.studyGroupId!)}>View study group <ArrowRight size={16} aria-hidden="true" /></button>}
        {mine ? <section className="status-reactors" aria-label="Reactions to your status">
          {people.length ? <ul>{people.map(({ member, reaction }) => <li key={member.id}>
            <span aria-label={reactions[reaction].label}>{reactions[reaction].symbol}</span>
            <MemberButton member={member} onProfile={onProfile} />
          </li>)}</ul> : <p>No reactions yet.</p>}
        </section> : <div className="status-reactions" role="group" aria-label="React to status">
          {statusReactions.map(kind => <button type="button" key={kind} aria-pressed={detail.myReaction === kind} disabled={busy}
            onClick={() => void react(kind)}><span aria-hidden="true">{reactions[kind].symbol}</span> {reactions[kind].label}{detail.reactions[kind] ? ` · ${detail.reactions[kind]}` : ""}</button>)}
        </div>}
        {actionError && <p className="workflow-error" role="alert">{actionError}</p>}
        <div className="status-viewer-tools">
          {mine ? confirmDelete ? <div className="status-delete-confirm">
            <p>Remove this update from Community?</p>
            <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button type="button" className="status-danger" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Confirm delete"}</button>
          </div> : <button type="button" className="status-danger" onClick={() => setConfirmDelete(true)}><Trash2 size={16} aria-hidden="true" /> Delete status</button>
            : <button type="button" onClick={() => onReport(card.id)}><Flag size={16} aria-hidden="true" /> Report status</button>}
        </div>
      </>}
    {(previous || next) && <nav className="status-viewer-navigation" aria-label="Browse statuses">
      <button type="button" className="secondary-app-button" disabled={busy || !previous} onClick={() => { if (previous) onMove(previous); }}><ArrowLeft size={16} aria-hidden="true" /> Previous</button>
      <button type="button" className="secondary-app-button" disabled={busy || !next} onClick={() => { if (next) onMove(next); }}>Next <ArrowRight size={16} aria-hidden="true" /></button>
    </nav>}
  </StatusDialog>;
}

export function CampusStatusView({ token, memberId, scope, onScope, onPeople, onProfile, onReport, onGroup, showToast }: {
  token: string; memberId: string; scope: CampusMemberScope;
  onScope: (scope: CampusMemberScope) => void; onPeople: () => void; onProfile: (id: string) => void;
  onGroup: (id: string) => void;
  onReport: (id: string) => void; showToast: (message: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listCampusStatuses>>>();
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [selectedId, setSelectedId] = useState<string>();
  const [composing, setComposing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void listCampusStatuses(token, page, scope, controller.signal).then((feed) => {
      if (!controller.signal.aborted) {
        const lastPage = Math.max(1, Math.ceil(feed.meta.total / feed.meta.limit));
        if (page > lastPage) setPage(lastPage);
        setResult(feed);
        setNow(Date.now());
        setError("");
      }
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Campus statuses could not be loaded.");
    });
    return () => controller.abort();
  }, [page, revision, scope, token]);
  useEffect(() => {
    const reload = () => { if (document.visibilityState === "visible") refresh(value => value + 1); };
    const timer = window.setInterval(reload, 60_000);
    document.addEventListener("visibilitychange", reload);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", reload); };
  }, []);
  useEffect(() => {
    const expiry = Math.min(...(result?.data ?? []).map(card => Date.parse(card.expiresAt)).filter(time => time > now));
    if (!Number.isFinite(expiry)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, expiry - Date.now()) + 40);
    return () => window.clearTimeout(timer);
  }, [now, result]);
  const activeRows = result?.meta.page === page ? result.data.filter(card => Date.parse(card.expiresAt) > now) : [];
  const index = activeRows.findIndex(card => card.id === selectedId);
  const selected = index < 0 ? undefined : activeRows[index];
  const pageCount = result ? Math.min(500, Math.ceil(result.meta.total / result.meta.limit)) : 0;
  function changeScope(next: CampusMemberScope) {
    if (next === scope) return;
    setPage(1);
    setResult(undefined);
    setError("");
    onScope(next);
  }

  return <section className="campus-status" aria-labelledby="campus-status-title">
    <header className="campus-status-heading">
      <div><h2 id="campus-status-title">Campus Status</h2><p>24-hour updates</p></div>
      <button type="button" className="status-add" onClick={() => setComposing(true)}><Plus size={18} aria-hidden="true" /> Add status</button>
    </header>
    <CampusMemberFilter label="Campus Status feed" scope={scope} onChange={changeScope} />
    {error && <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => { setError(""); refresh(value => value + 1); }}><RefreshCw size={16} aria-hidden="true" /> Retry</button></div>}
    {activeRows.length > 0 ? <ul className="status-cards">{activeRows.map(card => <li key={card.id}>
      <button type="button" className="status-card" data-tone={card.tone} onClick={() => setSelectedId(card.id)}>
        {card.hasPhoto ? <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={statusPhotoUrl(card.id)} alt="" loading="lazy" />
          <span className="sr-only">{card.body || "Photo update"}</span>
        </> : <span className="status-card-preview">{card.body}</span>}
        <span className="status-card-author"><strong>{card.author.id === memberId ? "You" : card.author.name}</strong>
          {card.reactionCount ? <small>{card.reactionCount} {card.reactionCount === 1 ? "reaction" : "reactions"}</small>
            : <time dateTime={card.createdAt}>{postedTime.format(new Date(card.createdAt))}</time>}</span>
      </button>
    </li>)}</ul> : !error && (result?.meta.page !== page ? <p className="status-empty" role="status">Loading campus statuses…</p>
      : scope === "following" ? <div className="status-following-empty"><p className="status-empty" role="status">No active updates from people you follow.</p>
        <button type="button" className="secondary-app-button" onClick={onPeople}>Find people</button></div>
        : <p className="status-empty" role="status">Share the first campus update.</p>)}
    <Pagination label="Campus Status pages" page={page} pageCount={pageCount} onPage={value => { setError(""); setPage(value); }} />
    {composing && <StatusComposer token={token} onClose={() => setComposing(false)} onPublished={() => {
      setComposing(false);
      changeScope("campus");
      setPage(1);
      refresh(value => value + 1);
      showToast("Status posted");
    }} />}
    {selected && <StatusViewer key={selected.id} card={selected} token={token} memberId={memberId}
      previous={activeRows[index - 1]?.id} next={activeRows[index + 1]?.id} onMove={setSelectedId}
      onClose={() => setSelectedId(undefined)} onDeleted={() => {
        setSelectedId(undefined);
        refresh(value => value + 1);
        showToast("Status deleted");
      }} onReport={id => { setSelectedId(undefined); onReport(id); }} onProfile={onProfile} onGroup={onGroup} />}
  </section>;
}
