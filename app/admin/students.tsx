import { useState, type FormEvent } from "react";
import { appealReasons, restrictionReasons, type AppealReason, type RestrictionReason } from "@/server/src/config/student-review";
import { dateLabel, message, staffAction } from "./access";

type Review = {
  id: string;
  reason: RestrictionReason;
  until: string;
  appeal?: AppealReason;
  upheld: boolean;
  canUphold: boolean;
};
type Student = { id: string; fullName: string; email: string; pendingDeletion: boolean; review: Review | null };
type Results = { results: Student[]; hasMore: boolean };
type Query = { query?: string; appeals?: boolean; page: number };
type Action = "suspend" | "restore" | "uphold";
const actionLabels = { suspend: "Suspend access", restore: "Restore access", uphold: "Keep end date" };

function Decision({ student, action, close }: {
  student: Student; action: Action; close: (updated?: Student) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [days, setDays] = useState(1);
  const [reason, setReason] = useState<RestrictionReason>();
  const review = student.review;

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!confirm) { setConfirm(true); return; }
    const path = "students/" + student.id + (review ? "/decision" : "/suspend");
    setBusy(true);
    setError("");
    try {
      const result = await staffAction<Student>(path, review ? { reviewId: review.id, decision: action } : { days, reason });
      close(result);
    } catch (issue) { setError(message(issue)); setBusy(false); }
  }

  return <form onSubmit={apply}>
    <h2>{confirm ? "Confirm decision" : actionLabels[action]}</h2>
    <div><strong>{student.fullName}</strong><p>{student.email}</p></div>
    {!review && !confirm ? <>
      <label>Reason for suspension<select required value={reason ?? ""} onChange={e => setReason(e.target.value as RestrictionReason)}>
        <option disabled value="">Choose a reason</option>
        {Object.entries(restrictionReasons).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Duration<select value={days} onChange={e => setDays(Number(e.target.value))}>
        {[1, 3, 7, 14].map(value => <option key={value} value={value}>{value} {value === 1 ? "day" : "days"}</option>)}
      </select></label>
      <p>Check the evidence first. A student with an active recovery case or a pending deletion request cannot be suspended here.</p>
    </> : <p className="staff-hint">
      {review ? action === "restore" ? "This student can sign in again immediately. Their previous sessions will stay closed." :
        "An independent review will be recorded. The restriction will end on " + dateLabel(review.until) + " WAT. This will close the appeal." :
        reason && restrictionReasons[reason] + ". Access will pause for " + days + (days === 1 ? " day." : " days.") +
        " This signs the student out on all devices. They can appeal at sign-in. Reports and messages stay intact."}
    </p>}
    {review?.appeal && <p>Appeal · {appealReasons[review.appeal]}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="staff-actions">
      <button type="submit" className={confirm && action !== "restore" ? "staff-danger" : "staff-primary"} disabled={busy}>
        {busy ? "Saving…" : confirm ? "Confirm decision" : "Review decision"}
      </button>
      <button type="button" disabled={busy} onClick={() => close()}>Cancel</button>
    </div>
  </form>;
}

export function Students() {
  const [query, setQuery] = useState<Query>();
  const [data, setData] = useState<Results>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ student: Student; action: Action }>();

  async function load(input: Query) {
    if (busy) return;
    setQuery(input);
    setData(undefined);
    setError("");
    setNotice("");
    setBusy(true);
    try { setData(await staffAction<Results>("students/search", input)); }
    catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }

  function close(updated?: Student) {
    if (updated) {
      setData({ results: [updated], hasMore: false });
      setQuery(undefined);
      setNotice(updated.review ? updated.review.upheld ? "Appeal reviewed. The original end date remains." : "Access paused. All sessions ended." : "Access restored.");
    }
    setEdit(undefined);
  }

  if (edit) return <section className="staff-panel"><Decision {...edit} close={close} /></section>;
  return <section className="staff-panel">
    <h2>Student accounts</h2>
    <p>Look up one verified student or open a review queue. Only use these details to resolve a campus case.</p>
    <form onSubmit={event => {
      event.preventDefault();
      void load({ query: String(new FormData(event.currentTarget).get("student")).trim(), page: 1 });
    }}>
      <label>School email or matric number
        <input name="student" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={4} maxLength={254} />
      </label>
      <div className="staff-actions">
        <button type="submit" className="staff-primary" disabled={busy}>Find student</button>
        <button type="button" disabled={busy} onClick={() => void load({ page: 1 })}>Suspensions</button>
        <button type="button" disabled={busy} onClick={() => void load({ appeals: true, page: 1 })}>Appeals</button>
      </div>
    </form>
    {busy && <p role="status">Checking accounts…</p>}
    {notice && <p role="status" className="staff-hint">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {data && !data.results.length && <p role="status">{query?.query ? "No eligible student matches this account." : query?.appeals ? "No pending appeals." : "No active suspensions."}</p>}
    {data?.results.map(student => {
      const review = student.review;
      return <article key={student.id} className="staff-measure">
        <div><h3>{student.fullName}</h3><p>{student.email}</p></div>
        {review ? <>
          <p>{restrictionReasons[review.reason]} · Until {dateLabel(review.until)} WAT</p>
          {review.appeal && <p>Appeal · {appealReasons[review.appeal]} {review.upheld ? "(reviewed)" : ""}</p>}
          {review.appeal && !review.canUphold && !review.upheld && <small>Only a different reviewer can confirm the restriction.</small>}
          <div className="staff-actions">
            <button type="button" onClick={() => setEdit({ student, action: "restore" })}>Restore access</button>
            {review.appeal && review.canUphold && !review.upheld && <button type="button" onClick={() => setEdit({ student, action: "uphold" })}>Keep end date</button>}
          </div>
        </> : student.pendingDeletion ? <p>Deletion requested. Use the Review centre to review this request.</p> : <>
          <small>Verified · Active</small>
          <div><button type="button" onClick={() => setEdit({ student, action: "suspend" })}>Suspend access</button></div>
        </>}
      </article>;
    })}
    {query && data && (query.page > 1 || data.hasMore) && <div className="staff-actions">
      <button type="button" disabled={query.page === 1} onClick={() => void load({ ...query, page: query.page - 1 })}>Previous</button>
      <button type="button" disabled={!data.hasMore} onClick={() => void load({ ...query, page: query.page + 1 })}>Next</button>
    </div>}
  </section>;
}
