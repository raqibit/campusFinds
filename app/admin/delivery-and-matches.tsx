import { useEffect, useState } from "react";
import { getMatchQuality, type MatchQualitySummary } from "@/lib/api";
import { dateLabel, message } from "./access";

export function DeliveryAndMatches({ days }: { days: number }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ revision: number; data?: MatchQualitySummary; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void getMatchQuality("", controller.signal, days).then(({ data }) => {
      if (!controller.signal.aborted) setResult({ revision, data });
    }, issue => {
      if (!controller.signal.aborted) setResult({ revision, error: message(issue) });
    });
    return () => controller.abort();
  }, [days, revision]);

  const data = result?.revision === revision ? result.data : undefined;
  const delivery = data?.delivery;
  const mismatches = data?.reasons.reduce((sum, row) =>
    sum + (row.reason === "unclear_photo" || row.reason === "other" ? 0 : row.count), 0) ?? 0;
  const known = mismatches + (data?.confirmedReturns ?? 0);
  return <section className="staff-measure" aria-label="Delivery and match quality">
    <div className="staff-row">
      <h3>Delivery and match quality</h3>
      <button type="button" disabled={revision !== result?.revision} onClick={() => setRevision(n => n + 1)}>Refresh metrics</button>
    </div>
    {revision !== result?.revision ? <p role="status">Checking recent outcomes…</p> :
      !data ? <p role="alert">{result.error}</p> : <>
        {delivery ? <>
          <dl className="staff-queues">
            <div><dt>Failed uploads</dt><dd>{delivery.uploadFailed} of {delivery.uploadSucceeded + delivery.uploadFailed}</dd></div>
            <div><dt>Failed email sends</dt><dd>{delivery.mailFailed} of {delivery.mailAccepted + delivery.mailFailed}</dd></div>
            <div><dt>Emails accepted by relay</dt><dd>{delivery.mailAccepted}</dd></div>
          </dl>
          <small>Recorded since {dateLabel(delivery.firstAt)} WAT in this period. Relay acceptance does not confirm inbox delivery.</small>
        </> : <p>No delivery measurements available for this period.</p>}
        <h3>Confirmed share of reviewed matches</h3>
        {known ? <p><strong>{Math.round(data.confirmedReturns * 100 / known)}%</strong> · {data.confirmedReturns} confirmed returns and {mismatches} reported mismatches</p> :
          <p>No confirmed returns or explicit mismatches in this period.</p>}
        <small>Based on completed handovers and owners reporting the wrong item, category, details, time or place. Unresolved suggestions and ambiguous feedback are excluded.</small>
      </>}
  </section>;
}
