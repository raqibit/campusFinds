import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, UserPlus } from "lucide-react";
import { dateLabel, message, roles, staffAction, staffRead, type Appointment, type Team } from "./access";

const reasons = { assignment: "New assignment", end: "End of appointment", review: "Access review", correction: "Correct an error" };
const powers = {
  security: "Review claims, manage collections and confirm handovers.",
  admin: "Manage recovery cases, moderate content and review account deletion requests. Cannot appoint staff.",
  revoke: "End management access immediately. The campus account and case history will remain.",
};
const events: Record<string, string> = {
  invited: "Invitation sent", delivery_failed: "Invitation failed", activated: "Access activated",
  unlocked: "Workspace unlocked", factor_replaced: "Authenticator replaced", revoked: "Access revoked",
  assigned_security: "Assigned security officer", assigned_admin: "Assigned administrator",
};

function History({ team }: { team: Team }) {
  return <>
    <p>Ten most recent staff events. Open the Review centre for the full audit trail.</p>
    <ul>{team.events.map(event => <li className="staff-person" key={event.id}>
      <div><strong>{events[event.action.replace(/^staff\./, "")] || "Access updated"}</strong>
        <small>{team.members.find(member => member.id === event.target)?.email || "Grant " + event.target.slice(-6)}
          {event.reason && " · " + reasons[event.reason as keyof typeof reasons]}</small></div>
      <small>{dateLabel(event.time)} WAT</small>
    </li>)}</ul>
    {!team.events.length && <p>No staff activity recorded.</p>}
  </>;
}

function Invite({ previous, done, cancel }: {
  previous?: Appointment; done: (message: string) => void; cancel: () => void;
}) {
  const [role, setRole] = useState<"security" | "admin">(previous?.role === "admin" ? "admin" : "security");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const duration = previous?.accessUntil ? Math.round((Date.parse(previous.accessUntil) - Date.parse(previous.sentAt)) / 86400000) : 90;
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim().toLowerCase();
    setBusy(true);
    setError("");
    try {
      await staffAction("invitations", { email, role, days: Number(data.get("days")) });
      done("Invitation sent to " + email + ". The code expires in 24 hours.");
    } catch (issue) { setError(message(issue)); setBusy(false); }
  }
  return <form onSubmit={send}>
    <h2>{previous ? "Send another invitation" : "Invite a staff member"}</h2>
    <p>Only approved staff addresses are eligible. Each person chooses their own password and sets up an authenticator.</p>
    <label>Institutional email<input required type="email" name="email" defaultValue={previous?.email} readOnly={!!previous} autoComplete="off" maxLength={254} /></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label>Role<select value={role} onChange={e => setRole(e.target.value === "admin" ? "admin" : "security")}>
        <option value="security">Security officer</option><option value="admin">Administrator</option>
      </select></label>
      <label>Access from today<select name="days" defaultValue={duration}>
        {[30, 90, 180, 365].map(day => <option key={day} value={day}>{day} days</option>)}
      </select></label>
    </div>
    <p className="staff-hint">{powers[role]} {previous && "A new invitation invalidates the previous code."}</p>
    {error && <p role="alert">{error}</p>}
    <div className="staff-actions">
      <button className="staff-primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send invitation"}</button>
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

function Manage({ person, done, cancel }: { person: Appointment; done: (message: string) => void; cancel: () => void }) {
  const [action, setAction] = useState<keyof typeof powers>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resend, setResend] = useState(false);
  const next = person.role === "admin" ? "security" : "admin";
  const active = person.state === "active";
  if (resend) return <Invite previous={person} done={done} cancel={cancel} />;

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !action) return;
    const reason = new FormData(event.currentTarget).get("reason");
    setBusy(true);
    setError("");
    try {
      await staffAction("team/" + person.id, { version: person.version, action, reason }, "PATCH");
      done(action === "revoke" ? "Access revoked." : "Role updated. The staff member must sign in again.");
    } catch (issue) { setError(message(issue)); setBusy(false); }
  }
  return <>
    <h2>{action ? "Confirm change" : "Manage access"}</h2>
    <div><strong>{person.email}</strong><p>{roles[person.role]} · {person.state}</p></div>
    {action ? <form onSubmit={apply}>
      <p className="staff-hint">{action === "revoke" ? powers.revoke : "Change role to " + roles[action] + ". " + powers[action]}
        {active && " Current sessions will end."}</p>
      <label>Reason<select name="reason" required defaultValue=""><option value="" disabled>Select a reason</option>
        {Object.entries(reasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {error && <p role="alert">{error}</p>}
      <div className="staff-actions">
        <button type="submit" className={action === "revoke" ? "staff-danger" : "staff-primary"} disabled={busy}>
          {busy ? "Saving…" : action === "revoke" ? "Confirm revocation" : "Confirm role change"}</button>
        <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
      </div>
    </form> : <>
      {person.inviteExpiresAt && person.state === "pending" && <p>Invitation expires {dateLabel(person.inviteExpiresAt)} WAT</p>}
      {person.accessUntil && person.state !== "revoked" && <p>Appointment ends {dateLabel(person.accessUntil)} WAT</p>}
      <div className="staff-actions">
        {active ? <button type="button" onClick={() => setAction(next)}>Change to {roles[next]}</button> :
          <button type="button" onClick={() => setResend(true)}>Send another invitation</button>}
        {person.state !== "revoked" && <button type="button" onClick={() => setAction("revoke")}>Revoke access</button>}
        <button type="button" onClick={cancel}>Back to staff</button>
      </div>
    </>}
  </>;
}

export function Appointments({ history }: { history: boolean }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [edit, setEdit] = useState<"invite" | Appointment>();
  const [result, setResult] = useState<{ key: string; team?: Team; error?: string }>();
  const key = page + "-" + revision;
  const team = result?.key === key ? result.team : undefined;
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void staffRead<Team>("team?page=" + page, controller.signal).then(team => {
      if (!controller.signal.aborted) setResult({ key, team });
    }, issue => {
      if (!controller.signal.aborted) setResult({ key, error: message(issue) });
    });
    return () => controller.abort();
  }, [page, key]);
  useEffect(() => { container.current?.focus(); }, [edit, key]);
  function close(message = "") {
    setEdit(undefined);
    setNotice(message);
    if (message) setPage(1);
    setRevision(value => value + 1);
  }
  const actions = { done: close, cancel: () => close() };
  return <section tabIndex={-1} ref={container} className="staff-panel" aria-label={history ? "Access history" : "Staff and access"}>
    {edit === "invite" ? <Invite {...actions} /> : edit ? <Manage person={edit} {...actions} /> : <>
      <div className="staff-row">
        <h2>{history ? "Access history" : "Staff and access"}</h2>
        {!history && <button type="button" className="staff-primary" onClick={() => setEdit("invite")}><UserPlus size={17} /> Invite staff</button>}
      </div>
      {notice && <p className="staff-hint" role="status">{notice}</p>}
      {result?.key !== key ? <p role="status">Loading staff records…</p>
        : !team ? <><p role="alert">{result.error}</p><button type="button" onClick={() => close()}>Retry</button></>
        : history ? <History team={team} /> : <>
          {team.members.length === 0 && <p>No staff invitations yet. Invite a security officer or an administrator.</p>}
          <ul>{team.members.map(person => <li key={person.id}>
            <button type="button" className="staff-person" onClick={() => setEdit(person)}>
              <span><strong>{person.email}</strong><small>{roles[person.role]}</small></span>
              <span className="flex items-center gap-2 capitalize">{person.state} <ChevronRight size={16} /></span>
            </button>
          </li>)}</ul>
          {(page > 1 || team.hasMore) && <div className="staff-actions">
            <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" disabled={!team.hasMore} onClick={() => setPage(page + 1)}>Next</button>
          </div>}
        </>}
    </>}
  </section>;
}
