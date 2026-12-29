import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Check, ShieldCheck } from "lucide-react";
import { campusTimeOffset, campusTimeZone } from "@/lib/campus";
import {
  apiConfigured,
  getClaimEvidenceUrl,
  listAdminAudit,
  listAdminClaims,
  listCampusLandmarks,
  reviewClaim,
  type ApiAdminClaim,
  type ApiAuditEvent,
  type ApiSession,
} from "@/lib/api";
import { ReportReviewPanel } from "./report-moderation";
import ForumModerationQueue from "@/components/forum-moderation-queue";
import { AccountDeletionQueue } from "@/components/account-deletion-queue";
import { CompactHeader, Pagination } from "@/components/campusfind-ui";
import type { CampusLandmark } from "@/server/src/config/campus-landmarks";

import { HandoverAgenda } from "./handover-agenda";
import { RecoveryOverview } from "./recovery-overview";
import { StaffPickupView } from "./staff-pickup-view";
import { MatchQualityView } from "./match-quality-view";

type AdminTab = "overview" | "handovers" | "pickups" | "quality" | "claims" | "reports" | "forum" | "deletions" | "audit";

const submissionTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: campusTimeZone });

function AuditLogPanel({ token }: { token: string }) {
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState("");
  const key = `${page}:${actionFilter}`;
  const [result, setResult] = useState<{ key: string; events: ApiAuditEvent[]; total: number; error: string } | null>(null);
  const loading = result?.key !== key;

  useEffect(() => {
    let active = true;
    void listAdminAudit(token, page, actionFilter || undefined)
      .then((res) => {
        if (!active) return;
        setResult({ key, events: res.data, total: res.meta.total, error: "" });
      })
      .catch((issue) => {
        if (active) {
          setResult({ key, events: [], total: 0, error: issue instanceof Error ? issue.message : "Could not load audit log." });
        }
      });
    return () => { active = false; };
  }, [token, page, actionFilter, key]);

  const events = result?.key === key ? result.events : [];
  const total = result?.key === key ? result.total : 0;
  const error = result?.key === key ? result.error : "";

  return (
    <section className="audit-log-panel" aria-label="Institution audit log">
      <div className="audit-filter-bar">
        <strong style={{ fontSize: "0.875rem" }}>{total} recorded event{total === 1 ? "" : "s"}</strong>
        <select
          aria-label="Filter audit events by action"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All actions</option>
          <option value="claim.reviewed">Claim reviewed</option>
          <option value="handover.confirmed">Handover confirmed</option>
          <option value="handover.completed">Handover completed</option>
          <option value="report.moderated">Report moderated</option>
          <option value="forum.flagged">Forum flag reviewed</option>
          <option value="account.deletion">Account deletion reviewed</option>
        </select>
      </div>

      {error && <p className="workflow-error" role="alert">{error}</p>}
      {loading ? (
        <p className="workflow-note" role="status">Loading audit log…</p>
      ) : events.length === 0 ? (
        <p className="workflow-note">No audit events match this filter yet.</p>
      ) : (
        events.map((item) => {
          const actorName =
            item.actor && typeof item.actor === "object"
              ? item.actor.fullName || item.actor.email || "Staff"
              : "Staff";
          return (
            <article key={item._id} className="audit-event-card">
              <div className="audit-event-head">
                <strong>{item.action}</strong>
                <small>{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</small>
              </div>
              <div className="audit-event-meta">
                <span>Actor: {actorName}</span>
                <span>Target: {item.targetType} ({item.targetId.slice(-6)})</span>
              </div>
            </article>
          );
        })
      )}
      <Pagination label="Audit log pages" page={page} pageCount={Math.max(1, Math.ceil(total / 30))} onPage={setPage} />
    </section>
  );
}

export function AdminView({
  session,
  showToast,
  onBack,
}: {
  session: ApiSession | null;
  showToast: (message: string) => void;
  onBack: () => void;
}) {
  const [activeTab, setActiveTab] = useState<AdminTab>(session?.user.role === "admin" ? "overview" : "claims");
  const [claims, setClaims] = useState<ApiAdminClaim[]>([]);
  const [claimPage, setClaimPage] = useState(1);
  const [claimTotal, setClaimTotal] = useState(0);
  const [claimPageLimit, setClaimPageLimit] = useState(25);
  const [claimsRevision, setClaimsRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState<{ id: string; status: "approved" | "rejected" | "more_evidence" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({});
  const [loadingEvidence, setLoadingEvidence] = useState<string | null>(null);
  const [handoverPlaces, setHandoverPlaces] = useState<CampusLandmark[]>([]);
  const tabsId = useId();
  const tabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!session || !apiConfigured || session.token === "campusfind-demo-session") return;
    const controller = new AbortController();
    void listCampusLandmarks(controller.signal, true).then(setHandoverPlaces).catch(() => undefined);
    return () => controller.abort();
  }, [session]);

  useEffect(() => {
    if (!session || !apiConfigured || session.token === "campusfind-demo-session") return;
    let active = true;
    void listAdminClaims(session.token, claimPage)
      .then((result) => {
        if (!active) return;
        setClaims(result.data);
        setClaimPageLimit(result.meta.limit);
        setClaimTotal(result.meta.total);
      })
      .catch((issue) => {
        if (active) setError(issue instanceof Error ? issue.message : "The claim queue could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [claimPage, claimsRevision, session]);

  function loadClaimsPage(page: number) {
    setError("");
    setLoading(true);
    setReviewing(null);
    setClaimPage(page);
    setClaimsRevision(revision => revision + 1);
  }

  function openStaffTab(tab: AdminTab) {
    if (busy || tab === activeTab) return;
    if (tab === "claims") loadClaimsPage(claimPage);
    setActiveTab(tab);
  }

  async function submitDecision(event: FormEvent<HTMLFormElement>, claim: ApiAdminClaim) {
    event.preventDefault();
    if (!session || !reviewing) return;
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const reviewNote = String(form.get("reviewNote") || "").trim();
    const handoverPoint = String(form.get("handoverPoint") || "").trim();
    const scheduledFor = String(form.get("scheduledFor") || "");
    try {
      const decision = await reviewClaim(session.token, claim._id, {
        status: reviewing.status,
        reviewNote,
        ...(reviewing.status === "approved" && !claim.match.foundReport.pickupDesk ? { handoverPoint, scheduledFor: new Date(scheduledFor + campusTimeOffset).toISOString() } : {}),
      });
      loadClaimsPage(1);
      tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
      showToast(
        reviewing.status === "approved"
          ? decision.deskPickup ? "Claim approved for desk pickup" : "Claim approved and handover scheduled"
          : reviewing.status === "rejected"
            ? "Claim rejected"
            : "More evidence requested",
      );
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The review decision could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function prepareEvidenceLink(claimId: string, index: number) {
    if (!session) return;
    const key = `${claimId}:${index}`;
    setLoadingEvidence(key);
    setError("");
    try {
      const result = await getClaimEvidenceUrl(session.token, claimId, index);
      setEvidenceUrls((current) => ({ ...current, [key]: result.url }));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The private evidence link could not be created.");
    } finally {
      setLoadingEvidence(null);
    }
  }

  function moveTabFocus(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const index = buttons.findIndex(button => button === event.target);
    if (index < 0) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next = event.key === "Home" ? buttons[0] : event.key === "End" ? buttons.at(-1)
      : step ? buttons[(index + buttons.length + step) % buttons.length] : undefined;
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  const authorisedStaff = session?.user.role === "security" || session?.user.role === "admin";
  const isAdmin = session?.user.role === "admin";

  if (!session || !apiConfigured || session.token === "campusfind-demo-session" || !authorisedStaff) {
    return (
      <main className="mobile-page admin-page">
        <CompactHeader title="Review centre" onBack={onBack} />
        <div className="empty-workflow">
          <span><ShieldCheck size={24} /></span>
          <h1>Staff access required</h1>
          <p>Only authorised UI campus security staff and administrators can review private claims.</p>
          <button type="button" className="primary-app-button" onClick={onBack}>Back to account</button>
        </div>
      </main>
    );
  }

  const tabs: { id: AdminTab; label: string }[] = isAdmin
    ? [
        { id: "overview", label: "Overview" },
        { id: "claims", label: `Claims (${claimTotal})` },
        { id: "handovers", label: "Handovers" },
        { id: "pickups", label: "Pickup desks" },
        { id: "quality", label: "Match quality" },
        { id: "reports", label: "Report review" },
        { id: "forum", label: "Community reports" },
        { id: "deletions", label: "Deletions" },
        { id: "audit", label: "Audit log" },
      ]
    : [{ id: "claims", label: `Claims (${claimTotal})` }, { id: "pickups", label: "Pickup desks" }, { id: "handovers", label: "Handovers" }];

  return (
    <main className="mobile-page admin-page staff-console">
      <CompactHeader title="Staff console" onBack={onBack} backDisabled={busy} />

      <div className="admin-tabs" role="tablist" aria-label="Staff console sections" ref={tabsRef} onKeyDown={moveTabFocus}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${tabsId}-${tab.id}`}
            aria-controls={`${tabsId}-panel-${tab.id}`}
            aria-selected={activeTab === tab.id}
            tabIndex={activeTab === tab.id ? 0 : -1}
            aria-disabled={busy || undefined}
            onClick={() => openStaffTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {tabs.filter(tab => tab.id !== activeTab).map(tab =>
        <div key={tab.id} id={`${tabsId}-panel-${tab.id}`} role="tabpanel" aria-labelledby={`${tabsId}-${tab.id}`} hidden />)}
      <div key={activeTab} className="staff-panel" role="tabpanel" tabIndex={0}
        id={`${tabsId}-panel-${activeTab}`} aria-labelledby={`${tabsId}-${activeTab}`}>
      {isAdmin && activeTab === "overview" && <RecoveryOverview token={session.token} onQueue={() => {
        openStaffTab("claims");
        tabsRef.current?.querySelector<HTMLButtonElement>('[aria-controls$="-panel-claims"]')?.focus();
      }} />}
      {activeTab === "handovers" && <HandoverAgenda session={session} staff />}
      {activeTab === "pickups" && <StaffPickupView token={session.token} showToast={showToast} />}
      {isAdmin && activeTab === "quality" && <MatchQualityView token={session.token} />}
      {activeTab === "claims" && (
        <>
          <header className="claim-queue-heading">
            <h2>Claim queue</h2>
            {claimTotal > 0 && !loading && <p>{claimTotal} open {claimTotal === 1 ? "claim" : "claims"} · Oldest first</p>}
          </header>
          {error && <p className="workflow-error" role="alert">{error}</p>}
          {loading ? (
            <p className="workflow-note" role="status">Loading the campus claim queue…</p>
          ) : claims.length === 0 ? (
            error ? <button type="button" className="secondary-app-button" onClick={() => loadClaimsPage(claimPage)}>Retry</button>
              : <p className="workflow-note">{claimTotal ? "No claims on this page." : "There are no open claims."}</p>
          ) : (
            claims.map((claim) => {
              const isActionable = claim.status === "pending" || claim.status === "more_evidence";
              const isReviewing = reviewing?.id === claim._id;
              const itemTitle = claim.match.foundReport.title || claim.match.lostReport.title;
              return (
                <article className="admin-claim" key={claim._id}>
                  <header className="admin-claim-heading">
                    <span className="mini-avatar" aria-hidden="true">
                      {claim.claimant.fullName.split(" ").map((part) => part[0]).slice(0, 2).join("").toUpperCase()}
                    </span>
                    <span>
                      <small>
                        Submitted <time dateTime={claim.createdAt}>{submissionTime.format(new Date(claim.createdAt))}</time> campus time
                      </small>
                      <h3>{itemTitle}</h3>
                      <p>{claim.claimant.fullName} · {claim.claimant.matricNumber} · {claim.match.scoringVersion === "direct-claim" ? "Direct claim" : "Match score " + claim.match.score + "/100"}</p>
                    </span>
                    <span className={claim.status === "pending" ? "case-state action" : "case-state"}>
                      {claim.status === "pending" ? "Needs review" : claim.status === "more_evidence" ? "Awaiting evidence" : claim.status}
                    </span>
                  </header>
                  <details className="claim-inspector" name="selected-claim"><summary>Review claim details</summary>
                  <section className="admin-evidence">
                    {claim.assessment && (
                      <p>
                        <strong>Review hints only</strong> · {claim.assessment.clueAgreement} ·{" "}
                        {claim.assessment.categoryAgreement == null ? "Direct claim, no independent category" : claim.assessment.categoryAgreement ? "Categories agree" : "Conflicting categories"}
                        {claim.assessment.privateMark && <span> · Claimed mark: {claim.assessment.privateMark}</span>}
                      </p>
                    )}
                    {!!claim.competing?.length && (
                      <details open>
                        <summary>{claim.competing.length} competing claim(s) for this item</summary>
                        {claim.competing.map((other) => (
                          <p key={other.id}>
                            Claim {other.id} · {other.status}
                            <br />
                            {other.privateDetail}
                            {other.privateMark && (
                              <>
                                <br />
                                Identifying mark · {other.privateMark}
                              </>
                            )}
                          </p>
                        ))}
                      </details>
                    )}
                    <b>Private ownership answer</b>
                    <p>{claim.privateDetail}</p>
                    {claim.match.foundReport.privateDetails && (
                      <>
                        <b>Finder’s verification detail</b>
                        <p>{claim.match.foundReport.privateDetails}</p>
                      </>
                    )}
                    {claim.proofCount ? (
                      <div className="admin-proof-list">
                        <b>Private attachments</b>
                        {Array.from({ length: claim.proofCount }, (_, index) => {
                          const evidenceKey = `${claim._id}:${index}`;
                          const url = evidenceUrls[evidenceKey];
                          return url ? (
                            <a key={evidenceKey} href={url} target="_blank" rel="noreferrer">
                              Open evidence {index + 1} (expires in 5 min)
                            </a>
                          ) : (
                            <button
                              key={evidenceKey}
                              type="button"
                              disabled={loadingEvidence === evidenceKey}
                              onClick={() => void prepareEvidenceLink(claim._id, index)}
                            >
                              {loadingEvidence === evidenceKey ? "Preparing…" : `Prepare secure link for evidence ${index + 1}`}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                    {claim.evidenceHistory?.length ? (
                      <details>
                        <summary>{claim.evidenceHistory.length} previous answer{claim.evidenceHistory.length === 1 ? "" : "s"}</summary>
                        {claim.evidenceHistory.map((version, index) => (
                          <p key={`${claim._id}-evidence-${index}`}>
                            {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(version.submittedAt))}:{" "}
                            {version.privateDetail}
                          </p>
                        ))}
                      </details>
                    ) : null}
                  </section>
                  {isActionable ? (
                    !isReviewing ? (
                      <div className="admin-actions">
                        <button type="button" className="approve-small" onClick={() => setReviewing({ id: claim._id, status: "approved" })}>
                          <Check size={15} />Approve
                        </button>
                        <button type="button" className="review-small" onClick={() => setReviewing({ id: claim._id, status: "more_evidence" })}>
                          Request evidence
                        </button>
                        <button type="button" className="review-small" onClick={() => setReviewing({ id: claim._id, status: "rejected" })}>
                          Reject
                        </button>
                      </div>
                    ) : (
                      <form className="admin-review-form" onSubmit={(event) => void submitDecision(event, claim)}>
                        <p className="admin-review-heading">
                          {reviewing.status === "approved"
                            ? claim.match.foundReport.pickupDesk ? "Approve desk pickup" : "Approve and arrange handover"
                            : reviewing.status === "rejected"
                              ? "Reject this claim"
                              : "Request more evidence"}
                        </p>
                        <label>
                          <span>Decision reason</span>
                          <textarea name="reviewNote" minLength={3} maxLength={1000} rows={3} required placeholder="Record the reason for this decision" />
                        </label>
                        {reviewing.status === "approved" && claim.match.foundReport.pickupDesk && <p>
                          The item is held at <strong>{claim.match.foundReport.pickupDesk.location}</strong> ({claim.match.foundReport.pickupDesk.hours}).
                        </p>}
                        {reviewing.status === "approved" && !claim.match.foundReport.pickupDesk && (
                          <>
                            <label>
                              <span>Handover point</span>
                              <input
                                name="handoverPoint"
                                list="admin-handover-points"
                                minLength={3}
                                maxLength={150}
                                required
                                placeholder="University Security Office"
                              />
                              <datalist id="admin-handover-points">
                                {handoverPlaces.length > 0 ? (
                                  handoverPlaces.map((place) => <option key={place.id} value={place.name} />)
                                ) : (
                                  <>
                                    <option value="University Security Office" />
                                    <option value="Senate House" />
                                    <option value="Students' Union Building" />
                                  </>
                                )}
                              </datalist>
                            </label>
                            <label>
                              <span>Scheduled date and time</span>
                              <input name="scheduledFor" type="datetime-local" required />
                              <small>West Africa Time (UTC+1)</small>
                            </label>
                          </>
                        )}
                        <div className="admin-actions">
                          <button type="submit" className="approve-small" disabled={busy}>{busy ? "Saving…" : "Save decision"}</button>
                          <button type="button" className="review-small" disabled={busy} onClick={() => setReviewing(null)}>Cancel</button>
                        </div>
                      </form>
                    )
                  ) : (
                    <div className="admin-status">
                      Decision recorded: <strong>{claim.status.replace("_", " ")}</strong>
                    </div>
                  )}
                  </details>
                </article>
              );
            })
          )}
          <Pagination label="Claim queue pages" page={claimPage} pageCount={Math.min(500, Math.ceil(claimTotal / claimPageLimit))}
            disabled={loading || busy} onPage={loadClaimsPage} />
        </>
      )}

      {isAdmin && activeTab === "reports" && <ReportReviewPanel token={session.token} />}
      {isAdmin && activeTab === "forum" && <ForumModerationQueue session={session} showToast={showToast} />}
      {isAdmin && activeTab === "deletions" && <AccountDeletionQueue session={session} />}
      {isAdmin && activeTab === "audit" && <AuditLogPanel token={session.token} />}
      </div>
    </main>
  );
}
