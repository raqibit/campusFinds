import { useEffect, useState } from "react";
import { getMatchQuality, type MatchQualitySummary } from "@/lib/api";
import { matchFeedbackLabels } from "@/server/src/config/match-feedback";

export function MatchQualityView({ token }: { token: string }) {
  const [summary, setSummary] = useState<MatchQualitySummary>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void getMatchQuality(token, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setSummary(data);
    }).catch(issue => {
      if (!controller.signal.aborted) setError((issue as Error).message);
    });
    return () => controller.abort();
  }, [token, attempt]);

  return <section className="pickup-console">
    <header className="claim-queue-heading"><h2>Match quality</h2><p>Confirmed returns and owner feedback from the last {summary?.days ?? 30} days.</p></header>
    {error ? <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>Retry</button></div>
      : !summary ? <p className="workflow-note" role="status">Loading match outcomes…</p> : <>
        <div className="match-quality-metrics">
          <div className="watch-panel"><strong>{summary.confirmedReturns}</strong><p>Confirmed returns</p></div>
          <div className="watch-panel"><strong>{summary.dismissals}</strong><p>Dismissals with a reason</p></div>
        </div>
        <section className="watch-panel" aria-label="Dismissal reasons">
          <h3>Dismissal reasons</h3>
          {summary.reasons.length > 0 ? <ul className="match-quality-reasons">{summary.reasons.map(({ reason, count }) =>
            <li key={reason}>{matchFeedbackLabels[reason]} <strong>{count}</strong></li>
          )}</ul> : <p>Owner feedback will appear here.</p>}
        </section>
        <section className="watch-panel" aria-label="Consented photo comparisons">
          <h3>Consented photo comparisons</h3>
          <p>Average scores for reports with a recorded outcome and photo matching consent on both sides.</p>
          {summary.photoComparisons.length ? <div className="match-quality-table"><table>
            <thead><tr><th scope="col">Scoring version</th><th scope="col">Outcome</th><th scope="col">Pairs</th><th scope="col">Mean score</th></tr></thead>
            <tbody>{summary.photoComparisons.map(row => <tr key={`${row.version}:${row.outcome}`}>
              <td>{row.version}</td><td>{row.outcome === "returned" ? "Returned" : "Dismissed"}</td><td>{row.pairs}</td><td>{row.meanScore}/100</td>
            </tr>)}</tbody>
          </table></div> : <p>There are no consented photo comparisons with a recorded outcome in this period.</p>}
        </section>
      </>}
  </section>;
}
