import { useEffect, useState } from "react";
import { ArrowRight, ClipboardList, MessageCircle } from "lucide-react";
import { CompactHeader, Pagination } from "@/components/campusfind-ui";
import { ReportImage } from "@/components/report-ui";
import { compareReportsForClaim, startDirectClaim, listMyReports, type ApiSession, type ApiMatch } from "@/lib/api";
import type { ItemReport } from "@/lib/types";

export function ClaimStartView({ report, session, onReady, onBack }: {
  report: ItemReport; session: ApiSession; onReady: (match: ApiMatch) => void; onBack: () => void;
}) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listMyReports>>>();
  const [failed, setFailed] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void listMyReports(session.token, { type: "lost", active: true, category: report.category, page, limit: 10 }).then(value => {
      if (active) { setResult(value); setFailed(""); }
    }).catch(error => { if (active) setFailed(error instanceof Error ? error.message : "Your lost reports could not be loaded."); });
    return () => { active = false; };
  }, [page, report.category, retry, session.token]);

  async function selectReport(id?: string) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try { onReady(id ? await compareReportsForClaim(session.token, id, report.id) : await startDirectClaim(session.token, report.id)); }
    catch (error) { setActionError(error instanceof Error ? error.message : "The comparison could not be started."); }
    finally { setBusy(false); }
  }

  return <main className="mobile-page claim-page">
    <CompactHeader title="Start a claim" onBack={onBack} backDisabled={busy} />
    <section className="claim-item"><div><ReportImage report={report} alt="" illustrate /></div>
      <span><small>Found item</small><strong>{report.title}</strong><p>{report.location}</p></span></section>
    <section className="claim-start-list" aria-labelledby="claim-source-title">
      <h2 id="claim-source-title">Is this your item?</h2>
      <p>Share one private detail to start a claim and message the finder. No new public report is needed.</p>
      <button className="primary-app-button" type="button" onClick={() => void selectReport()} disabled={busy}><MessageCircle size={18} aria-hidden="true" /> Claim this item</button>
      <h3>Or link an existing lost report</h3>
      {failed ? <div className="workflow-note"><p role="alert">{failed}</p><button type="button" className="secondary-app-button" onClick={() => { setFailed(""); setRetry(value => value + 1); }}>Try again</button></div>
        : result?.meta.page !== page ? <p role="status">Loading your reports…</p>
          : result.data.length ? <ul>{result.data.map(item => <li key={item._id}>
            <button type="button" className="secondary-app-button" disabled={busy} onClick={() => void selectReport(item._id)}>
              <ClipboardList size={17} aria-hidden="true" /><span>{item.title}</span><ArrowRight size={16} aria-hidden="true" />
            </button>
          </li>)}</ul> : <p>You have no active lost reports in this category.</p>}
      {result && <Pagination label="Lost reports" page={page} pageCount={Math.min(500, Math.ceil(result.meta.total / result.meta.limit))} disabled={busy} onPage={setPage} />}
      {actionError && <p className="workflow-error" role="alert">{actionError}</p>}
      {busy && <p role="status">Preparing your claim…</p>}

    </section>
  </main>;
}
