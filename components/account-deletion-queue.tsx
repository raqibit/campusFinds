import { useEffect, useState } from "react";
import { decideAccountDeletion, listAccountDeletions, type AccountDeletionEntry, type ApiSession } from "@/lib/api";

export function AccountDeletionQueue({ session }: { session: ApiSession }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<AccountDeletionEntry[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [decision, setDecision] = useState<{ id: string; status: "approved" | "declined" } | null>(null);
  const { token } = session;

  useEffect(() => {
    if (!open) return;
    let active = true;
    void listAccountDeletions(token, page).then((result) => {
      if (active) { setEntries(result.data); setHasMore(result.meta.hasMore); }
    }).catch((issue) => { if (active) setError(issue instanceof Error ? issue.message : "The queue could not load."); });
    return () => { active = false; };
  }, [open, page, refresh, token]);

  async function submit() {
    if (!decision || busy) return;
    setError(""); setNotice(""); setBusy(true);
    try {
      await decideAccountDeletion(token, decision.id, decision.status);
      setNotice(decision.status === "approved" ? "Account deletion approved." : "Account deletion declined.");
      setEntries(null); setDecision(null); setPage(1); setRefresh((value) => value + 1);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The decision could not be saved.");
    } finally { setBusy(false); }
  }

  return <section className="student-section deletion-section">
    <h2>Account deletion requests</h2>
    <button type="button" className="secondary-app-button" aria-expanded={open} disabled={busy} onClick={() => { setOpen(!open); setError(""); }}> {open ? "Hide deletion queue" : "Open deletion queue"}</button>
    {open && <>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <p className={notice ? "workflow-note" : "sr-only"} role="status">{notice}</p>
      {!entries && !error && <p role="status">Loading deletion requests…</p>}
      {entries?.length === 0 && <p>No pending deletion requests.</p>}
      {entries?.map((entry) => <article className="deletion-queue-entry" key={entry.id}>
        <strong>{entry.fullName}</strong><span>{entry.email}</span><small>Requested {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(entry.requestedAt))}</small>
        {decision?.id === entry.id ? <div className="settings-confirm"><p>{decision.status === "approved" ? "Approve and close this account?" : "Decline this request?"}</p><button type="button" className="student-danger-button" disabled={busy} onClick={() => void submit()}>Confirm {decision.status === "approved" ? "approval" : "decline"}</button><button type="button" className="secondary-app-button" disabled={busy} onClick={() => setDecision(null)}>Cancel</button></div>
          : <div className="settings-confirm"><button type="button" className="student-danger-button" disabled={busy} onClick={() => setDecision({ id: entry.id, status: "approved" })}>Approve deletion</button><button type="button" className="secondary-app-button" disabled={busy} onClick={() => setDecision({ id: entry.id, status: "declined" })}>Decline</button></div>}
      </article>)}
      {(hasMore || page > 1 || error) && <div className="settings-confirm">
        {page > 1 && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => { setEntries(null); setDecision(null); setPage(page - 1); }}>Previous</button>}
        {hasMore && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => { setEntries(null); setDecision(null); setPage(page + 1); }}>Next</button>}
        {error && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => { setError(""); setEntries(null); setDecision(null); setRefresh((value) => value + 1); }}>Refresh queue</button>}
      </div>}
    </>}
  </section>;
}
