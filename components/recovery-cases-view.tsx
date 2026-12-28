import { DirectList } from "./direct-view";
import { directEnabled } from "@/lib/direct";
import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, Check, MapPin } from "lucide-react";
import { CompactHeader, Pagination } from "@/components/campusfind-ui";
import { apiConfigured, listRecoveryCases, type ApiSession, type RecoveryCase } from "@/lib/api";
import { campusTimeZone } from "@/lib/campus";
import { recoveryTimeline } from "@/lib/recovery-timeline";

import { HandoverAgenda } from "./handover-agenda";

const stateLabels: Record<RecoveryCase["stage"], string> = {
  match: "Possible match",
  review: "In review",
  more_evidence: "Evidence requested",
  handover: "Handover scheduled",
  returned: "Returned",
  closed: "Closed",
};

const campusDate = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: campusTimeZone });

function caseGuidance(item: RecoveryCase) {
  if (item.stage === "handover" && item.handover) {
    if (item.handover.pickupHours) return item.role === "owner"
      ? "Collect your item during desk hours. Generate your code when you arrive."
      : "Campus staff are holding the item for collection.";
    return item.handover.confirmedAt
      ? "You confirmed the handover. Waiting for the other person."
      : "Meet at the approved location, then confirm the handover.";
  }
  if (item.stage === "more_evidence") {
    return item.role === "owner" ? "Add the evidence requested by the reviewer." : "Waiting for the owner to add evidence.";
  }
  if (item.stage === "review") return "University staff are reviewing the claim.";
  if (item.stage === "returned") return item.handover?.pickupHours ? "Campus staff confirmed collection." : "Both participants confirmed the return.";
  if (item.stage === "closed") return item.claim?.status === "rejected" ? "The claim was declined." : "This recovery case is closed.";
  return item.role === "owner" ? "Compare the reports before submitting a claim." : "Review the suggestion and keep the item safe.";
}

function CaseCard({ item, onOpen }: { item: RecoveryCase; onOpen: (item: RecoveryCase) => void }) {
  const closed = item.stage === "closed";
  const events = recoveryTimeline(item);
  const title = item.action === "handover" ? item.handover?.pickupHours ? "View pickup" : "View handover"
    : item.action === "claim" && item.stage === "more_evidence" ? "Add evidence"
    : item.action === "claim" ? "View claim" : item.stage === "match" ? "Review match" : "View case details";
  const steps = [
    { label: "Match", done: item.stage !== "match", current: item.stage === "match" },
    { label: "Claim", done: Boolean(item.claim), current: item.stage === "more_evidence" },
    { label: "Review", done: item.claim?.status === "approved" || item.claim?.status === "rejected", current: item.stage === "review" },
    { label: "Handover", done: Boolean(item.handover?.completedAt), current: item.stage === "handover" },
  ];
  return (
    <article className="recovery-case-card" data-attention={item.needsAttention || undefined}>
      <div className="recovery-case-heading">
        <div>
          <h2>{item.title}</h2>
          <small>{item.role === "owner" ? "Your lost report" : "Your found report"}</small>
        </div>
        <span className={item.needsAttention ? "case-state action" : "case-state"}>{item.stage === "handover" && item.handover?.pickupHours ? "Ready for pickup" : stateLabels[item.stage]}</span>
      </div>
      {!closed && <ol className="case-steps" aria-label="Recovery progress">
        {steps.map((step) => <li key={step.label} data-done={step.done} aria-current={step.current ? "step" : undefined}>
          <span className="case-step-marker" aria-hidden="true">{step.done && <Check size={11} strokeWidth={3} />}</span>
          {step.label}<span className="sr-only">{step.current ? ", current step" : step.done ? ", completed" : ", upcoming"}</span>
        </li>)}
      </ol>}
      <p>{caseGuidance(item)}</p>
      {!!events.length && <details className="case-history">
        <summary>Recovery timeline</summary>
        <ol aria-label="Recovery events in campus time">
          {item.discoveryDate && <li>Item found<time dateTime={item.discoveryDate}>{item.discoveryDate}</time></li>}
          {events.map(event => <li key={event.label}>{event.label}
            <time dateTime={event.at}>{campusDate.format(new Date(event.at))} WAT</time>
          </li>)}
        </ol>
      </details>}
      {item.handover && !item.handover.completedAt && (
        <div className="case-schedule">
          <span><MapPin size={16} aria-hidden="true" />{item.handover.point}</span>
          <span><CalendarDays size={16} aria-hidden="true" />{item.handover.pickupHours || <time dateTime={item.handover.scheduledFor}>{campusDate.format(new Date(item.handover.scheduledFor))} campus time</time>}</span>
        </div>
      )}
      <button type="button" className={item.needsAttention ? "primary-app-button" : "secondary-app-button"} onClick={() => onOpen(item)}>
        {title}<ArrowRight size={16} aria-hidden="true" />
      </button>
    </article>
  );
}

export function RecoveryCasesView({ session,onDirect, reportId, onHandover, onReports, onBack, onOpen, onStudyGroups, onSignIn, onBrowse }: {
  onDirect:(id:string)=>void;
  reportId?: string;
  onHandover: (id: string) => void;
  onReports: () => void;
  session: ApiSession | null;
  onBack: () => void;
  onOpen: (item: RecoveryCase) => void;
  onStudyGroups: () => void;
  onSignIn: () => void;
  onBrowse: () => void;
}) {
  const [agenda, setAgenda] = useState(false);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listRecoveryCases>> | null>(null);
  const [error, setError] = useState("");
  const canLoad = apiConfigured && Boolean(session && session.token !== "campusfind-demo-session");

  useEffect(() => {
    if (!session || !canLoad) return;
    let active = true;
    void listRecoveryCases(session.token, page, 10, reportId).then((next) => {
      if (active) { setResult(next); setError(""); }
    }).catch((issue) => {
      if (active) setError(issue instanceof Error ? issue.message : "Your cases could not be loaded.");
    });
    return () => { active = false; };
  }, [canLoad, page, retry, session, reportId]);

  const items = (result?.meta.page === page ? result.data : []).toSorted((left, right) =>
    Number(right.needsAttention) - Number(left.needsAttention));
  const loading = canLoad && !error && result?.meta.page !== page;

  return <main className="mobile-page profile-page recovery-cases-page">
    <CompactHeader title={reportId ? "Matches for this item" : "Your activity"} onBack={onBack} />
    {session && !reportId && (
      <div className="recovery-toolbar">
        <div className="segmented-tools" role="group" aria-label="Activity view">
          <button type="button" aria-pressed={!agenda} onClick={() => setAgenda(false)}>Cases</button>
          <button type="button" aria-pressed={agenda} onClick={() => setAgenda(true)}>My handovers</button>
        </div>
        <button type="button" className="secondary-app-button" onClick={onReports}>My reports <ArrowRight size={16} aria-hidden="true" /></button>
        {canLoad && <button type="button" className="secondary-app-button" onClick={onStudyGroups}>My study groups <ArrowRight size={16} aria-hidden="true" /></button>}
      </div>
    )}
    {!agenda && session && canLoad && directEnabled && <>
      <DirectList session={session} report={reportId} onOpen={onDirect}/>
      {!reportId && ["admin","security"].includes(session.user.role) && <DirectList session={session} review onOpen={onDirect}/>}
    </>}
    {agenda && session ? <HandoverAgenda session={session} onOpen={onHandover} /> : !session ? <div className="empty-workflow"><h2>Sign in to see your cases</h2><button type="button" className="primary-app-button" onClick={onSignIn}>Sign in</button></div>
      : loading ? <p className="workflow-note" role="status">Loading your cases…</p>
      : error ? <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => { setError(""); setRetry((value) => value + 1); }}>Retry</button></div>
      : items.length ? <div className="recovery-case-list">{items.map((item) => <CaseCard key={item.id} item={item} onOpen={onOpen} />)}</div>
      : <div className="empty-workflow"><h2>No suggested matches yet</h2><p>Suggested matches for your campus reports will appear here.</p><button type="button" className="secondary-app-button" onClick={onBrowse}>Browse campus reports</button></div>}
    {!agenda && <Pagination label="Recovery case pages" page={page} pageCount={Math.min(500, Math.ceil((result?.meta.total ?? 0) / (result?.meta.limit ?? 10)))}
      disabled={loading} onPage={(next) => { setError(""); setPage(next); }} />}
  </main>;
}
