import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, ChartNoAxesCombined, Clock3, GraduationCap, History, Users } from "lucide-react";
import { getRecoveryOverview, type RecoveryOverview } from "@/lib/api";
import { dateLabel, message, roles, staffRead, type Access, type StaffRole } from "./access";
import { Appointments } from "./team";
import { ReportHealth } from "./report-health";
import { DeliveryAndMatches } from "./delivery-and-matches";
import { Students } from "./students";

type Snapshot = { checkedAt: string; deletions: number; flags: number; failedInvites: number; pending: number; failed: number };

function Operations() {
  const [revision, setRevision] = useState(0);
  const [current, setCurrent] = useState<{ revision: number; data?: Snapshot; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void staffRead<Snapshot>("operations", controller.signal).then(data => {
      if (!controller.signal.aborted) setCurrent({ revision, data });
    }, issue => {
      if (!controller.signal.aborted) setCurrent({ revision, error: message(issue) });
    });
    return () => controller.abort();
  }, [revision]);
  const data = current?.data;
  return <section className="staff-panel">
    <div className="staff-row">
      <h2>Operations</h2>
      <button type="button" disabled={current?.revision !== revision} onClick={() => setRevision(n => n + 1)}>Refresh</button>
    </div>
    {current?.revision !== revision ? <p role="status">Checking queues…</p> : !data ? <p role="alert">{current.error}</p> : <>
      <dl className="staff-queues">
        <div><dt>Reports waiting for matching</dt><dd>{data.pending}</dd></div>
        <div><dt>Failed matching jobs</dt><dd>{data.failed}</dd></div>
        <div><dt>Community flags</dt><dd>{data.flags}</dd></div>
        <div><dt>Deletion requests</dt><dd>{data.deletions}</dd></div>
        <div><dt>Undelivered invitations</dt><dd>{data.failedInvites}</dd></div>
      </dl>
      <small>API and database responded at {dateLabel(data.checkedAt)} WAT.</small>
      <ReportHealth />
    </>}
  </section>;
}

function Overview() {
  const [days, setDays] = useState(7);
  const [revision, setRevision] = useState(0);
  const key = days + "-" + revision;
  const [result, setResult] = useState<{ key: string; stats?: RecoveryOverview; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void getRecoveryOverview("", days, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setResult({ key, stats: data });
    }, issue => {
      if (!controller.signal.aborted) setResult({ key, error: message(issue) });
    });
    return () => controller.abort();
  }, [days, key]);
  const stats = result?.key === key ? result.stats : undefined;
  const period = stats?.cohort;
  return <section className="staff-panel">
    <div className="staff-row">
      <h2>Recovery overview</h2>
      <select aria-label="Reporting period" value={days} onChange={event => setDays(Number(event.target.value))}>
        {[7, 30, 90].map(count => <option key={count} value={count}>Last {count} days</option>)}
      </select>
    </div>
    {result?.key !== key ? <p role="status">Loading campus activity…</p>
      : result.error ? <><p role="alert">{result.error}</p><button type="button" onClick={() => setRevision(n => n + 1)}>Retry</button></> :
      stats && <>
        <dl className="staff-stats">
          <div><dt>Lost reports</dt><dd>{stats.lostReportsPublished}</dd></div>
          <div><dt>Handovers completed</dt><dd>{stats.handoversCompleted}</dd></div>
          <div><dt>Pending claims now</dt><dd>{stats.pending}</dd></div>
        </dl>
        {period && <div className="staff-measure">
          <h3>Confirmed returns within {period.followUpDays} days</h3>
          {period.eligible ? <>
            <p><strong>{Math.round(period.recovered / period.eligible * 100)}%</strong> · {period.recovered} of {period.eligible} lost reports</p>
            <progress value={period.recovered} max={period.eligible} aria-label="Confirmed returns" />
          </> : <p>No eligible lost reports in this period.</p>}
          <small>Reports from {period.from.slice(0, 10)} through {new Date(Date.parse(period.until) - 1).toISOString().slice(0, 10)} UTC. Recent reports need a full follow-up period.</small>
        </div>}
      </>}
    <DeliveryAndMatches key={days} days={days} />
  </section>;
}

export function Console({ role, access }: { role: StaffRole; access: Access }) {
  const [view, setView] = useState<"overview" | "people" | "audit" | "students">("overview");
  return <div className="staff-layout">
    <aside className="staff-rail">
      <div>
        <p className="staff-eyebrow">{roles[role]}</p>
        <h1>Campus operations</h1>
        <p>{access.email}</p>
      </div>
      {(role === "owner" || access.studentReview) && <nav aria-label="Staff workspace">
        <button type="button" aria-pressed={view === "overview"} onClick={() => setView("overview")}><ChartNoAxesCombined size={18} /> Overview</button>
        {access.studentReview && <button type="button" aria-pressed={view === "students"} onClick={() => setView("students")}><GraduationCap size={18} /> Students</button>}
        {role === "owner" && <>
          <button type="button" aria-label="Staff and access" aria-pressed={view === "people"} onClick={() => setView("people")}><Users size={18} /> <span>Staff<span className="staff-wide"> and access</span></span></button>
          <button type="button" aria-label="Access history" aria-pressed={view === "audit"} onClick={() => setView("audit")}><History size={18} /> <span><span className="staff-wide">Access </span>history</span></button>
        </>}
      </nav>}
      {access.unlockedUntil && <small><Clock3 size={15} className="inline" aria-hidden="true" /> Locks at {dateLabel(access.unlockedUntil)} WAT</small>}
    </aside>
    <div className="grid min-w-0 gap-5 content-start">
      {view === "overview" ? <>
        {role !== "security" && <Overview />}
        <section className="staff-panel">
          <h2>Review centre</h2>
          <p>{role === "security" ? "Review ownership claims, check the handover agenda and manage collection at the pickup desk." :
            "Review claims, handovers, reports, community flags and student deletion requests."}</p>
          <Link prefetch={false} className="staff-primary" href="/?view=review">Open review centre <ArrowUpRight size={17} /></Link>
        </section>
        {role === "owner" && <Operations />}
      </> : view === "students" && access.studentReview ? <Students /> :
        role === "owner" && <Appointments key={view} history={view === "audit"} />}
    </div>
  </div>;
}
