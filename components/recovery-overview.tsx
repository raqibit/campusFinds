import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { getRecoveryOverview, type RecoveryOverview as Overview } from "@/lib/api";
import { downloadQrLabel } from "@/lib/profile-qr";

const chartDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function formatReturnTime(minutes: number | null) {
  if (minutes === null) return "—";
  if (minutes < 1) return "<1 min";
  return minutes < 60 ? `${Math.round(minutes)} min` : `${Math.round(minutes / 6) / 10} hr`;
}

function downloadCounts(data: Overview) {
  const rows = ["Date (UTC),Lost reports,Completed handovers", ...data.daily.map(day => `${day.date},${day.lost},${day.returned}`)];
  const url = URL.createObjectURL(new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "campusfind-recovery-counts.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RecoveryOverview({ token, onQueue }: { token: string; onQueue: () => void }) {
  const [days, setDays] = useState(7);
  const [retry, setRetry] = useState(0);
  const [labelError, setLabelError] = useState("");
  const [result, setResult] = useState<{ days: number; retry: number; data?: Overview; error?: string }>();
  const current = result?.days === days && result.retry === retry ? result : undefined;
  const data = current?.data;
  useEffect(() => {
    const controller = new AbortController();
    void getRecoveryOverview(token, days, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setResult({ days, retry, data });
    }).catch(() => { if (!controller.signal.aborted) setResult({ days, retry, error: "Campus statistics could not be loaded." }); });
    return () => controller.abort();
  }, [days, token, retry]);
  const peak = Math.max(0, ...(data?.daily.flatMap(row => [row.lost, row.returned]) ?? []));
  const top = Math.max(2, Math.ceil(peak / 2) * 2);
  const chartDates = data?.daily.filter((_, i, rows) => i === 0 || i === Math.floor(rows.length / 2) || i === rows.length - 1);
  return <section className="stats-panel">
    <header>
      <h2>Recovery overview</h2>
      <label>Period <select value={days} onChange={e => setDays(Number(e.target.value))}><option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label>
    </header>
    {!current ? <p className="workflow-note" role="status">Loading campus statistics…</p> : current.error ? (
      <div className="workflow-note"><p role="alert">{current.error}</p><button type="button" className="secondary-app-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
    ) : data && <>
      <div className="stat-grid">
        <article><h3>Lost reports</h3><strong>{data.lostReportsPublished}</strong></article>
        <article><h3>Completed handovers</h3><strong>{data.handoversCompleted}</strong></article>
        <article>
          <h3>Median time to return</h3><strong>{formatReturnTime(data.medianReportToReturnMinutes)}</strong>
          <small>{data.timedHandovers === 0 ? "No timed returns yet" : `Based on ${data.timedHandovers} ${data.timedHandovers === 1 ? "return" : "returns"}`}</small>
        </article>
        <button type="button" className="open-claim-queue" onClick={onQueue}>
          <span>Claims awaiting review</span><strong>{data.pending}</strong>
          <span>Open claim queue <ArrowUpRight size={16} aria-hidden="true" /></span>
        </button>
      </div>
      {data.operations && <section className="trend-panel">
        <h3>Needs attention now</h3>
        <p>{data.operations.overdue} claims waiting over 48 hours · {data.operations.awaitingEvidence} awaiting evidence · {data.operations.openFlags} open community reports</p>
        <h3>API health</h3>
        <p>{data.operations.health.requests} requests · {data.operations.health.errors} server errors · {data.operations.health.slow} took at least 2 seconds</p>
        <p className="trend-subtitle">Last 15 minutes on this server. Counts reset on restart.</p>
      </section>}
      {data.cohort && <section className="trend-panel">
        <h3>Recovery within {data.cohort.followUpDays} days</h3>
        <p>{data.cohort.eligible
          ? `${(100 * data.cohort.recovered / data.cohort.eligible).toFixed(1)}% · ${data.cohort.recovered} of ${data.cohort.eligible} lost reports`
          : "No eligible lost reports in this reporting window."}</p>
        <p className="trend-subtitle">Reports published from {chartDate.format(new Date(data.cohort.from))} through {chartDate.format(new Date(Date.parse(data.cohort.until) - 1))} UTC had a full {data.cohort.followUpDays}-day follow-up.</p>
      </section>}
      <section className="trend-panel">
        <h3>Reports and returns by day</h3>
        <p className="trend-subtitle">Dates shown in UTC</p>
        {peak > 0 ? <>
          <div className="trend-legend"><span>Lost reports</span><span>Completed handovers</span></div>
          <div className="trend-chart" role="img" aria-label="Daily lost reports and completed handovers. Exact counts appear in the daily counts table.">
            <div className="trend-axis" aria-hidden="true"><span>{top}</span><span>{top / 2}</span><span>0</span></div>
            <div className="trend-plot" aria-hidden="true">
              {data.daily.map(row => <div key={row.date}><i style={{ height: row.lost / top * 100 + "%" }} /><i style={{ height: row.returned / top * 100 + "%" }} /></div>)}
            </div>
            <div className="trend-dates" aria-hidden="true">
              {chartDates?.map(row => <span key={row.date}>{chartDate.format(new Date(row.date))}</span>)}
            </div>
          </div>
        </> : <p>No lost reports or completed handovers in this period.</p>}
        <details>
          <summary>View daily counts</summary>
          <table>
            <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Lost</th><th scope="col">Returned</th></tr></thead>
            <tbody>{data.daily.map(row => <tr key={row.date}><th scope="row"><time dateTime={row.date}>{chartDate.format(new Date(row.date))}</time></th><td>{row.lost}</td><td>{row.returned}</td></tr>)}</tbody>
          </table>
        </details>
        <button type="button" className="secondary-app-button" onClick={() => downloadCounts(data)}>Download daily counts</button>
      </section>
      <p className="self-return-count">{data.selfRecovered} {data.selfRecovered === 1 ? "item" : "items"} marked as found by their owners across all dates.</p>
      {!!data.stations?.length && <section className="trend-panel">
        <h3>Reporting stations</h3>
        {labelError && <p role="alert">{labelError}</p>}
        {data.stations.map(station => <button className="secondary-app-button" key={station.id} type="button" onClick={() => {
          setLabelError("");
          try {
            const url = new URL("/", window.location.origin);
            url.searchParams.set("station", station.id);
            downloadQrLabel(url.href, `campusfind-${station.id}.png`);
          } catch (issue) { setLabelError(issue instanceof Error ? issue.message : "The label could not be created."); }
        }}>Download {station.name} label</button>)}
      </section>}
    </>}
  </section>;
}
