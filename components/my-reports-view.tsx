import { useEffect, useRef, useState } from "react";
import { ReportReviewForm } from "./report-moderation";
import { ChevronRight, MapPin, PackageOpen, Trash2 } from "lucide-react";
import { CompactHeader, Pagination } from "@/components/campusfind-ui";
import { ReportImage, ReportKind, ReportStatusBadge } from "@/components/report-ui";
import { apiConfigured, deleteReport, listMyReports, permanentlyDeleteReport, restoreReport, resolveReport, type ApiPageMeta, type ApiReport, type ApiSession } from "@/lib/api";
import { displayReportLocation, mapApiReport } from "@/lib/report-mapping";
import type { ItemReport } from "@/lib/types";

export function MyReportsView({ session, refreshKey, onBack, onOpen, onEdit, onMatches, onRemovedFromFeed, showToast }: {
  onMatches: (id: string) => void;
  session: ApiSession | null;
  refreshKey: number;
  onBack: () => void;
  onOpen: (report: ItemReport) => void;
  onEdit: (id: string) => void;
  onRemovedFromFeed: (id: string) => void;
  showToast: (message: string) => void;
}) {
  const [trash, setTrash] = useState(false);
  const [undoItem, setUndoItem] = useState<ApiReport | null>(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ data: ApiReport[]; meta: ApiPageMeta } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ApiReport | null>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const trashButton = useRef<HTMLButtonElement>(null);
  const [loadError, setLoadError] = useState<{ page: number; message: string } | null>(null);
  const [actionError, setActionError] = useState("");
  const canLoad = Boolean(session && apiConfigured && session.token !== "campusfind-demo-session");

  useEffect(() => {
    if (!session || !canLoad) return;
    let active = true;
    void listMyReports(session.token, { page, trash }).then((response) => {
      if (!active) return;
      const lastPage = Math.max(1, Math.ceil(response.meta.total / response.meta.limit));
      if (page > lastPage) setPage(lastPage);
      else setResult(response);
      setLoadError(null);
    }).catch((issue) => {
      if (active) setLoadError({
        page,
        message: issue instanceof Error ? issue.message : "Your reports could not be loaded.",
      });
    });
    return () => { active = false; };
  }, [session, canLoad, page, trash, revision, refreshKey]);

  async function resolve(report: ApiReport) {
    if (!session) return;
    const selfRecovered = report.type === "lost";
    if (selfRecovered && !window.confirm("Found " + report.title + " yourself? This closes the report and stops matching.")) return;
    setBusyId(report._id);
    setActionError("");
    try {
      await resolveReport(session.token, report._id, selfRecovered ? "self_recovered" : undefined);
      setResult((current) => current && {
        ...current,
        data: current.data.map((item) => item._id === report._id ? { ...item, status: "archived", resolution: selfRecovered ? "self_recovered" : undefined } : item),
      });
      onRemovedFromFeed(report._id);
      showToast(selfRecovered ? "Report closed. You found this item yourself." : "Report resolved and archived");
    } catch (issue) {
      setActionError(issue instanceof Error ? issue.message : "This report could not be resolved.");
    } finally {
      setBusyId(null);
    }
  }

  function switchFolder(next: boolean) {
    if (next === trash) return;
    setTrash(next); setResult(null); setLoadError(null); setActionError(""); setPage(1);
  }

  async function move(report: ApiReport, action: "trash" | "restore" | "purge") {
    if (!session || busyId) return;
    setBusyId(report._id);
    setActionError("");
    try {
      if (action === "restore") await restoreReport(session.token, report._id);
      else if (action === "purge") await permanentlyDeleteReport(session.token, report._id);
      else await deleteReport(session.token, report._id);
      if (action === "trash") {
        onRemovedFromFeed(report._id);
        setUndoItem(report);
      } else if (undoItem?._id === report._id) setUndoItem(null);
      if (trash || action === "trash") {
        setResult(current => current && {
          data: current.data.filter(item => item._id !== report._id),
          meta: { ...current.meta, total: Math.max(0, current.meta.total - 1) },
        });
      }
      setRevision(current => current + 1);
      if (action !== "trash") showToast(action === "restore" ? "Report restored" : "Report permanently deleted");
      if (action === "purge") requestAnimationFrame(() => trashButton.current?.focus());
    } catch (issue) {
      setActionError(issue instanceof Error ? issue.message : "The report could not be updated.");
    } finally {
      setBusyId(null);
    }
  }

  if (!canLoad) return <main className="mobile-page profile-page"><CompactHeader title="My reports" onBack={onBack} /><div className="empty-workflow"><span><PackageOpen size={24} /></span><h1>Sign in to manage reports</h1><p>Your report history is available only to your verified account.</p><button type="button" className="primary-app-button" onClick={onBack}>Back to account</button></div></main>;

  const reports = result?.meta.page === page ? result.data : null;
  const error = loadError?.page === page ? loadError.message : "";
  const pageCount = result ? Math.min(500, Math.ceil(result.meta.total / result.meta.limit)) : 0;

  return <main className="mobile-page profile-page my-reports-page">
    <CompactHeader title="My reports" onBack={onBack} />
    <div className="segmented-tools" role="group" aria-label="Report folders">
      <button type="button" aria-pressed={!trash} disabled={Boolean(busyId)} onClick={() => switchFolder(false)}>My reports</button>
      <button type="button" ref={trashButton} aria-pressed={trash} disabled={Boolean(busyId)} onClick={() => switchFolder(true)}>Trash</button>
    </div>
    {undoItem && !trash && <div className="report-undo"><p role="status">{undoItem.title} moved to Trash.</p><button type="button" className="secondary-app-button" disabled={Boolean(busyId)} onClick={() => void move(undoItem, "restore")}>Undo</button></div>}
    {actionError && <p className="workflow-error" role="alert">{actionError}</p>}
    {error && <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => { setLoadError(null); setRevision((current) => current + 1); }}>Retry</button></div>}
    {!reports ? (!error && <p className="workflow-note" role="status">Loading your reports…</p>) : reports.length === 0 ? <div className="empty-workflow"><span><PackageOpen size={24} /></span><h2>{trash ? "Trash is empty" : "No reports yet"}</h2><p>{trash ? "Deleted reports stay here until you restore or permanently delete them." : "Your lost and found reports will appear here."}</p></div> : <div className="my-report-list">{reports.map((report) => {
      const item = mapApiReport(report);
      if (trash) return <article className="my-report-card" key={report._id}>
        <div className="my-report-main trashed-report">
          <span className="my-report-art"><Trash2 size={23} aria-hidden="true" /></span>
          <span><ReportKind report={item} /><strong>{report.title}</strong><span className="my-report-meta">{report.category} · {displayReportLocation(item)}</span></span>
        </div>
        <div className="my-report-actions">
          <button type="button" disabled={Boolean(busyId)} onClick={() => void move(report, "restore")}>Restore</button>
          <button type="button" className="danger" disabled={Boolean(busyId)} onClick={() => { setPendingDelete(report); deleteDialog.current?.showModal(); }}>Delete permanently</button>
        </div>
      </article>;
      const canResolve = report.status === "open" || report.status === "matched";
      const canDelete = canResolve || report.status === "archived";
      const busy = busyId === report._id;
      return <article className="my-report-card" key={report._id}>
        <button type="button" className="my-report-main" onClick={() => onOpen(item)}>
          <span className="my-report-art"><ReportImage report={item} alt="" /></span>
          <span>
            <span className="my-report-labels"><ReportKind report={item} />{report.resolution === "self_recovered"
              ? <span className="report-status returned">Found independently</span>
              : <ReportStatusBadge status={report.status} />}</span>
            <strong>{report.title}</strong>
            <span className="my-report-meta"><MapPin size={14} aria-hidden="true" />{displayReportLocation(item)} · {item.date}</span>
          </span>
          <ChevronRight size={17} aria-hidden="true" />
        </button>
        {report.moderationDecision && <p>Reviewer decision · {report.moderationDecision.reason}</p>}
        {report.appealPending && <p role="status">Your appeal is awaiting review.</p>}
        {report.status === "rejected" && !report.appealPending && session && <details><summary>Appeal this decision</summary>
          <ReportReviewForm token={session.token} id={report._id} actions={["appeal"]} onDone={() => setRevision(value => value + 1)} /></details>}
        <div className="my-report-actions">
          {canResolve && <button type="button" disabled={Boolean(busyId)} onClick={() => onEdit(report._id)}>{report.type === "lost" ? "Add or edit details" : "Edit"}</button>}
          {report.type === "lost" && (canResolve || report.status === "claimed") && <button type="button" onClick={() => onMatches(report._id)}>Review possible matches</button>}
          {canResolve && <button type="button" disabled={Boolean(busyId)} onClick={() => void resolve(report)}>{busy ? "Saving…" : report.type === "lost" ? "I found it myself" : "Resolve"}</button>}
          {canDelete && <button type="button" className="danger" disabled={Boolean(busyId)} onClick={() => void move(report, "trash")}>Move to Trash</button>}
        </div>
      </article>;
    })}</div>}
    <Pagination label="Report pages" page={page} pageCount={pageCount} disabled={Boolean(busyId)} onPage={(next) => { setActionError(""); setPage(next); }} />
    <dialog ref={deleteDialog} className="report-delete-dialog" aria-labelledby="report-delete-title" aria-describedby="report-delete-description" onClose={() => setPendingDelete(null)}>
      <h2 id="report-delete-title">Delete this report permanently?</h2>
      <p id="report-delete-description">This removes {pendingDelete?.title} and its photos from Trash. You can’t undo this.</p>
      <div>
        <button type="button" className="secondary-app-button" onClick={() => deleteDialog.current?.close()}>Cancel</button>
        <button type="button" className="secondary-app-button danger" disabled={!pendingDelete || Boolean(busyId)} onClick={() => {
          deleteDialog.current?.close();
          if (pendingDelete) void move(pendingDelete, "purge");
        }}>Delete permanently</button>
      </div>
    </dialog>
  </main>;
}
