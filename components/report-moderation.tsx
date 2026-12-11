import { useEffect, useState } from "react";
import { actOnReport, reportReviewQueue, type ReportReviewAction, type ReportReviewQueue, type ReviewEntry } from "@/lib/api";

const queueLabels: Record<ReportReviewQueue, string> = {
  flagged: "Flagged",
  appealed: "Appealed",
  overdue: "Overdue",
  reviewed: "Reviewed",
  delivery: "Handover due",
};

export function ReportReviewForm({
  token,
  id,
  actions,
  onDone,
}: {
  token: string;
  id: string;
  actions: ReportReviewAction[];
  onDone?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <form
      className="report-review-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        setBusy(true);
        setMessage("");
        try {
          await actOnReport(
            token,
            id,
            actions.length === 1 ? actions[0] : (values.get("action") as ReportReviewAction),
            String(values.get("reason")),
          );
          form.reset();
          setMessage("Decision recorded.");
          onDone?.();
        } catch (issue) {
          setMessage(issue instanceof Error ? issue.message : "Please try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {actions.length > 1 && (
        <select name="action" aria-label="Moderation action">
          {actions.map((action) => (
            <option key={action} value={action}>
              {action}
            </option>
          ))}
        </select>
      )}
      <input
        name="reason"
        minLength={5}
        maxLength={500}
        required
        aria-label="Reason for moderation action"
        placeholder="Reason (5+ characters)…"
      />
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : actions.length === 1 ? `Submit ${actions[0]}` : "Record"}
      </button>
      {message && <small role="status">{message}</small>}
    </form>
  );
}

export function ReportReviewPanel({ token }: { token: string }) {
  const [queue, setQueue] = useState<ReportReviewQueue>("flagged");
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: ReviewEntry[]; error?: string }>();
  const key = [queue, page, revision].join("/");

  useEffect(() => {
    let active = true;
    reportReviewQueue(token, queue, page)
      .then((rows) => {
        if (active) setResult({ key, rows });
      })
      .catch((issue) => {
        if (active) setResult({ key, rows: [], error: issue.message });
      });
    return () => { active = false; };
  }, [token, queue, page, key]);

  return (
    <section className="report-review-panel" aria-label="Report moderation queues">
      <div className="review-queue-pills" role="group" aria-label="Moderation queue">
        {(["flagged", "appealed", "overdue", "reviewed", "delivery"] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={queue === item}
            onClick={() => {
              setQueue(item);
              setPage(1);
            }}
          >
            {queueLabels[item]}
          </button>
        ))}
      </div>

      {result?.key !== key ? (
        <p className="workflow-note" role="status">Loading {queueLabels[queue].toLowerCase()} reports…</p>
      ) : result.error ? (
        <div className="workflow-note">
          <p role="alert">{result.error}</p>
          <button type="button" className="secondary-app-button" onClick={() => refresh((n) => n + 1)}>
            Retry
          </button>
        </div>
      ) : result.rows.length === 0 ? (
        <p className="workflow-note">No reports in {queueLabels[queue].toLowerCase()} queue.</p>
      ) : (
        result.rows.map((row) => (
          <article key={row._id} className="review-entry-card">
            <div className="review-entry-head">
              <strong>{row.title}</strong>
              <span className={`report-status ${row.status}`}>{row.status}</span>
            </div>
            {row.moderationHistory && row.moderationHistory.length > 0 && (
              <ul className="review-entry-history">
                {row.moderationHistory.map((event, index) => (
                  <li key={index}>
                    <strong>{event.action}</strong> ({event.previous} → {event.next}): {event.reason} ·{" "}
                    {new Date(event.at).toLocaleString()}
                  </li>
                ))}
              </ul>
            )}
            {["flagged", "appealed", "overdue"].includes(queue) && (
              <ReportReviewForm
                token={token}
                id={row._id}
                actions={queue === "appealed" ? ["restore", "reject"] : queue === "overdue" ? ["reject"] : ["dismiss", "reject"]}
                onDone={() => refresh((n) => n + 1)}
              />
            )}
          </article>
        ))
      )}

      {(page > 1 || (result?.key === key && result.rows.length === 25)) && (
        <div className="list-pagination">
          <button
            type="button"
            className="secondary-app-button"
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </button>
          <span>Page {page}</span>
          <button
            type="button"
            className="secondary-app-button"
            disabled={result?.key !== key || result.rows.length !== 25}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
