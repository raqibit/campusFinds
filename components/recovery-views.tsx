import { useEffect, useMemo, useState, type FormEvent } from "react";
import { campusTimeZone } from "@/lib/campus";
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  FileText,
  LockKeyhole,
  MapPin,
  MessageCircle,
  PackageCheck,
  Plus,
  ShieldCheck,
  GitCompareArrows,
  X,
} from "lucide-react";
import {
  apiConfigured,
  confirmHandover,
  generatePickupCode,
  getMyClaimForMatch,
  getMyHandover,
  ApiRequestError,
  releaseUpload,
  submitClaim,
  uploadFile,
  type ApiClaimRecord,
  type ApiHandover,
  type ApiMatch,
  type ApiSession,
} from "@/lib/api";
import type { ItemReport } from "@/lib/types";
import { CompactHeader } from "@/components/campusfind-ui";
import { ReportImage } from "@/components/report-ui";
import { reportOwnerId } from "@/lib/report-mapping";
import { matchFeedbackLabels, matchFeedbackReasons, type MatchFeedbackReason } from "@/server/src/config/match-feedback";

function formatAttrs(attrs?: ItemReport["attributes"]) {
  if (!attrs) return "";
  return [attrs.colour, attrs.brand, attrs.model].filter(Boolean).join(" · ");
}

export function MatchView({
  lost,
  found,
  score,
  directClaim, alerted,
  factors: matchFactors,
  reasons, imageCompared,
  status,
  canClaim,
  dismissBusy,
  onBack,
  onClaim,
  onChat,
  onDismiss,
}: {
  lost: ItemReport;
  found: ItemReport;
  score: number;
  directClaim?: boolean;
  alerted?: boolean;
  factors: ApiMatch["factors"];
  reasons?: string[];
  imageCompared?: boolean;
  status: ApiMatch["status"];
  canClaim: boolean;
  dismissBusy?: boolean;
  onBack: () => void;
  onClaim: () => void;
  onChat: () => void;
  onDismiss?: (reason?: MatchFeedbackReason) => void;
}) {
  const [confirmDismiss, setConfirmDismiss] = useState(false);
  const [dismissReason, setDismissReason] = useState<MatchFeedbackReason | "">("");
  const canComparePhotos = imageCompared ?? [lost, found].every(report =>
    (report.image || report.images?.length) && (!report.photoKinds?.length || report.photoKinds.includes("actual")));
  const factorRows = [
    ["Image", canComparePhotos ? matchFactors.image : null],
    ["Description", matchFactors.text],
    ["Details", matchFactors.attributes],
    ["Location", lost.locationUnknown || found.locationUnknown ? null : matchFactors.location],
    ["Date", lost.happenedAt === null || found.happenedAt === null ? null : matchFactors.date],
  ] as const;
  const lostAttrs = formatAttrs(lost.attributes);
  const foundAttrs = formatAttrs(found.attributes);

  return (
    <main className="mobile-page match-page">
      <CompactHeader title={directClaim ? "Recovery case" : "Possible match"} onBack={onBack} />
      <section className="match-score-card">
        <span><GitCompareArrows size={20} /></span>
        <div>
          <p className="micro-label">{status === "suggested" ? "Possible match" : `Case ${status.replace("_", " ")}`}</p>
          <h1>{directClaim ? "Ownership claim" : score + "% match"}</h1>
          <p>{directClaim ? "Compare private details and arrange a safe return after review." : "Compare both reports before making a claim."}</p>
        </div>
      </section>
      {!directClaim && <div className="match-pair">
        <article>
          <div><ReportImage report={lost} /></div>
          <small>{canClaim ? "Your lost report" : "Owner’s lost report"}</small>
          <h3>{lost.title}</h3>
          <p><MapPin size={12} />{lost.location}</p>
          {lostAttrs && <small>{lostAttrs}</small>}
        </article>
        <span className="match-connector"><GitCompareArrows size={17} /></span>
        <article>
          <div><ReportImage report={found} /></div>
          <small>{canClaim ? "Found nearby" : "Your found report"}</small>
          <h3>{found.title}</h3>
          <p><MapPin size={12} />{found.location}</p>
          {foundAttrs && <small>{foundAttrs}</small>}
        </article>
      </div>}
      {!directClaim && <section className="factor-card">
        <div className="section-title"><div><h2>Compare the details</h2></div></div>
        {Boolean(reasons?.length) && <ul>{reasons?.map(reason => <li key={reason}>{reason}</li>)}</ul>}
        {factorRows.map(([label, value]) => (
          <div className="factor-row" key={label}>
            <span><b>{label}</b><em>{value === null ? "Not compared" : `${value}%`}</em></span>
            {value !== null && <div><i style={{ width: `${value}%` }} /></div>}
          </div>
        ))}
      </section>}
      {(status === "approved" || status === "reviewing" || (status === "suggested" && alerted)) &&
        ![found, lost].some(item => ["returned", "archived", "rejected"].includes(item.status)) && (
        <button type="button" className="secondary-app-button match-chat-button" onClick={onChat}>
          <MessageCircle size={17} />{canClaim ? "Message finder" : "Message privately"}
        </button>
      )}
      {status === "rejected" || found.status === "returned" || lost.status === "returned" ? (
        <section className="match-next">
          <ShieldCheck size={21} />
          <div><strong>This match is closed.</strong><p>You can review the clues from this case.</p></div>
        </section>
      ) : status === "reviewing" || status === "approved" ? (
        <section className="match-next"><ShieldCheck size={21} />
          <div><strong>{status === "approved" ? "Awaiting pickup" : "Claim under review"}</strong>
            <p>{status === "approved" ? "Check Activity for the handover details." : "You can compare details privately while the claim is reviewed."}</p>
            {canClaim && <button type="button" className="secondary-app-button" onClick={onClaim}>View claim</button>}
          </div>
        </section>
      ) : canClaim ? (
        <>
          <section className="match-next">
            <ShieldCheck size={21} />
            <div>
              <strong>Ready to verify?</strong>
              <p>Tell us one private detail that only the owner should know. An administrator reviews every claim.</p>
            </div>
          </section>
          <div className="inline-actions">
            <button type="button" className="primary-app-button" onClick={onClaim}>
              This is mine <ArrowRight size={18} />
            </button>
            <button
              type="button"
              className="secondary-app-button"
              disabled={dismissBusy}
              onClick={() => (onDismiss && status === "suggested" ? setConfirmDismiss(true) : onBack())}
            >
              Not my item
            </button>
          </div>
          {confirmDismiss && onDismiss && (
            <div className="dismiss-confirm-bar" role="region" aria-label="Confirm match dismissal">
              <p>Dismiss this suggested match? You won’t be prompted about this pairing again.</p>
              <div className="mobile-form"><label><span id="match-dismiss-reason">Reason for dismissing (optional)</span>
                <select aria-labelledby="match-dismiss-reason" value={dismissReason} disabled={dismissBusy} onChange={event => setDismissReason(event.target.value as MatchFeedbackReason | "")}>
                  <option value="">Choose a reason</option>
                  {matchFeedbackReasons.map(reason => <option key={reason} value={reason}>{matchFeedbackLabels[reason]}</option>)}
                </select>
              </label></div>
              <div className="dismiss-confirm-actions">
                <button
                  type="button"
                  className="secondary-app-button"
                  disabled={dismissBusy}
                  onClick={() => setConfirmDismiss(false)}
                >
                  Keep match
                </button>
                <button
                  type="button"
                  className="secondary-app-button student-danger-button"
                  disabled={dismissBusy}
                  onClick={() => onDismiss(dismissReason || undefined)}
                >
                  {dismissBusy ? "Dismissing…" : "Dismiss match"}
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <section className="match-next">
          <ShieldCheck size={21} />
          <div>
            <strong>This match is linked to your found report.</strong>
            <p>The item owner can submit a private claim. You will be notified when the claim is reviewed.</p>
          </div>
        </section>
      )}
    </main>
  );
}

export function NoMatchView({ onBack }: { onBack: () => void }) {
  return <main className="mobile-page match-page"><CompactHeader title="Possible matches" onBack={onBack} /><div className="empty-workflow"><span><GitCompareArrows size={24} /></span><h1>No possible matches yet</h1><p>When a report matches one of yours, you will see the details and score here.</p><button type="button" className="primary-app-button" onClick={onBack}>Back to CampusFind</button></div></main>;
}

export function ClaimView({ matchId, report, session, demoMode, onBack, onDone, onChat, showToast }: {
  matchId: string;
  report: ItemReport;
  session: ApiSession | null;
  demoMode: boolean;
  onBack: () => void;
  onDone: () => void;
  onChat: () => void;
  showToast: (message: string) => void;
}) {
  const [claim, setClaim] = useState<{ id: string; status: string } | null>(null);
  const [existingClaim, setExistingClaim] = useState<ApiClaimRecord | null>(null);
  const claimCheckKey = `${session?.token || "demo"}:${matchId}`;
  const [checkedClaimKey, setCheckedClaimKey] = useState("");
  const checkingExisting = !demoMode && Boolean(session) && checkedClaimKey !== claimCheckKey;
  const [submitting, setSubmitting] = useState(false);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const proofPreviewUrl = useMemo(() => {
    if (!proofFile || !proofFile.type.startsWith("image/")) return "";
    return URL.createObjectURL(proofFile);
  }, [proofFile]);

  useEffect(() => {
    if (!proofPreviewUrl) return;
    return () => URL.revokeObjectURL(proofPreviewUrl);
  }, [proofPreviewUrl]);

  useEffect(() => {
    if (demoMode || !session) return;
    let active = true;
    void getMyClaimForMatch(session.token, matchId).then((current) => {
      if (!active) return;
      setExistingClaim(current || null);
    }).catch((issue) => {
      if (active) setError(issue instanceof Error ? issue.message : "Your existing claim could not be loaded.");
    }).finally(() => {
      if (active) setCheckedClaimKey(claimCheckKey);
    });
    return () => { active = false; };
  }, [session, matchId, demoMode, claimCheckKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const privateDetail = String(form.get("privateDetail") || "");
    let uploadedEvidenceKey: string | null = null;
    try {
      if (demoMode) {
        setClaim({ id: `CF-DEMO-${Date.now().toString().slice(-6)}`, status: "pending" });
        showToast("Demo claim submitted for review");
      } else {
        if (!session) throw new Error("Sign in before submitting an ownership claim.");
        const evidence = proofFile ? await uploadFile(session.token, proofFile, "claim-evidence") : null;
        uploadedEvidenceKey = evidence?.key || null;
        const result = await submitClaim(session.token, { matchId, privateDetail, privateMark: String(form.get("privateMark") || ""), proofKeys: evidence ? [evidence.key] : [] });
        setClaim({ id: result.id, status: result.status });
        setExistingClaim({ _id: result.id, status: result.status, createdAt: result.createdAt, match: { _id: matchId } });
        showToast("Claim submitted for private review");
      }
    } catch (issue) {
      if (uploadedEvidenceKey && session) await releaseUpload(session.token, uploadedEvidenceKey, "claim-evidence").catch(() => undefined);
      setError(issue instanceof Error ? issue.message : "We could not submit your claim. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (claim) return <main className="mobile-page claim-success"><CompactHeader title="Claim submitted" onBack={onBack} /><span><CheckCircle2 size={39} /></span><p className="micro-label">Claim received</p><h1>Your claim is submitted.</h1><p>Talk privately with the finder while your ownership details are reviewed. A match score never proves ownership.</p><div><small>Claim reference</small><strong>{claim.id}</strong><small>Status: {claim.status}</small></div><>{!demoMode && claim && <button type="button" className="primary-app-button" onClick={onChat}>Message finder</button>}<button type="button" className="secondary-app-button" onClick={onDone}>View updates</button></></main>;
  if (checkingExisting) return <main className="mobile-page claim-page"><CompactHeader title="Verify ownership" onBack={onBack} /><p className="workflow-note">Checking your claim status…</p></main>;
  if (existingClaim && existingClaim.status !== "more_evidence") {
    const title = existingClaim.status === "approved" ? "Your claim was approved." : existingClaim.status === "rejected" ? "Your claim was not approved." : "Your claim is awaiting review.";
    const detail = existingClaim.status === "approved" ? "Check your alerts for the agreed handover point and time." : existingClaim.status === "rejected" ? existingClaim.reviewNote || "Contact your university administrator if you need help with this decision." : "An authorised administrator will review the private information you submitted.";
    return <main className="mobile-page claim-success"><CompactHeader title="Claim status" onBack={onBack} /><span><ShieldCheck size={39} /></span><p className="micro-label">Claim status</p><h1>{title}</h1><p>{detail}</p><div><small>Claim reference</small><strong>{existingClaim._id}</strong><small>Status: {existingClaim.status.replace("_", " ")}</small></div><>{!demoMode && existingClaim.status !== "rejected" && <button type="button" className="primary-app-button" onClick={onChat}>Message finder</button>}<button type="button" className="secondary-app-button" onClick={onDone}>View updates</button></></main>;
  }
  const requestingMoreEvidence = existingClaim?.status === "more_evidence";
  return (
    <main className="mobile-page claim-page">
      <CompactHeader title="Verify ownership" onBack={onBack} />
      <section className="claim-item">
        <div><ReportImage report={report} /></div>
        <span><small>You are claiming</small><strong>{report.title}</strong><p><MapPin size={12} />{report.location}</p></span>
      </section>
      {requestingMoreEvidence && (
        <section className="claim-request-note">
          <strong>More information requested</strong>
          <p>{existingClaim.reviewNote || "Please add another detail that helps verify ownership."}</p>
        </section>
      )}
      <form onSubmit={(event) => void submit(event)}>
        <div className="claim-intro">
          <span><LockKeyhole size={20} /></span>
          <div>
            <h1>{requestingMoreEvidence ? "Add the requested information." : "Tell us something only the owner would know."}</h1>
            <p>Your answer is hidden from the public and shared only with an authorised reviewer.</p>
          </div>
        </div>
        <label className="claim-question">
          <span>Distinctive mark or inscription (optional)</span>
          <input name="privateMark" maxLength={200} />
        </label>
        <label className="claim-question">
          <span>Private identifying detail</span>
          <textarea
            name="privateDetail"
            rows={3}
            minLength={10}
            maxLength={1500}
            required
            placeholder="For example: a name inside, a unique scratch or something kept in the item…"
          />
          <small>Never enter a password, card PIN or bank information. An administrator may request more evidence.</small>
        </label>
        <label className="claim-proof">
          <Camera size={20} />
          <span>
            <b>{proofFile ? "Change private evidence" : "Add a private photo or receipt"}</b>
            <small>PDF, JPG, PNG or WEBP · up to 8 MB · optional</small>
          </span>
          <Plus size={17} />
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(event) => {
              const file = event.target.files?.[0] || null;
              event.currentTarget.value = "";
              if (file && file.size > 8 * 1024 * 1024) {
                setProofFile(null);
                setError("Evidence files must be 8 MB or smaller.");
                return;
              }
              setError("");
              setProofFile(file);
            }}
          />
        </label>
        {proofFile && (
          <div className="proof-preview-card" aria-label="Selected evidence attachment">
            {proofPreviewUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={proofPreviewUrl} alt={proofFile.name} />
              : <FileText size={24} aria-hidden="true" />}
            <div className="proof-preview-meta">
              <b title={proofFile.name}>{proofFile.name}</b>
              <small>{Math.max(1, Math.round(proofFile.size / 1024))} KB</small>
            </div>
            <button
              type="button"
              className="upload-preview-remove"
              aria-label="Remove attached evidence"
              onClick={() => setProofFile(null)}
            >
              <X size={15} />
            </button>
          </div>
        )}
        {error && <p className="workflow-error" role="alert">{error}</p>}
        <label className="claim-check">
          <input type="checkbox" required />
          <span>I confirm that this item belongs to me and the information is truthful.</span>
        </label>
        <button className="primary-app-button" type="submit" disabled={submitting}>
          {submitting ? "Sending…" : requestingMoreEvidence ? "Resubmit for review" : "Submit claim"}
          <ArrowRight size={18} />
        </button>
      </form>
    </main>
  );
}

const pickupTime = new Intl.DateTimeFormat("en-NG", { timeStyle: "short", timeZone: campusTimeZone });

function PickupAccess({ token, id, onCollected }: { token: string; id: string; onCollected: () => void }) {
  const [pickupCode, setPickupCode] = useState<{ code: string; expiresAt: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!pickupCode) return;
    const timer = window.setTimeout(() => setPickupCode(undefined), Math.max(0, Date.parse(pickupCode.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pickupCode]);

  async function issueCode() {
    setBusy(true);
    setError("");
    setPickupCode(undefined);
    try {
      const { data } = await generatePickupCode(token, id);
      setPickupCode(data);
    } catch (issue) {
      if (issue instanceof ApiRequestError && issue.code === "PICKUP_COMPLETED") onCollected();
      else setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="pickup-access" aria-label="Pickup code">
    <p>Generate a code at the desk and show it to campus staff. It is valid for 10 minutes.</p>
    {pickupCode && <div className="pickup-token" role="status">
      <strong aria-label={pickupCode.code.split("").join(" ")}>{pickupCode.code}</strong>
      <small>Expires at {pickupTime.format(new Date(pickupCode.expiresAt))} campus time</small>
    </div>}
    <button type="button" className={pickupCode ? "secondary-app-button" : "primary-app-button"} disabled={busy} onClick={() => void issueCode()}>
      {busy ? "Generating…" : pickupCode ? "Generate new code" : "Generate pickup code"}
    </button>
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>;
}

export function HandoverView({ session, handoverId, showToast, onBack }: {
  session: ApiSession | null;
  handoverId: string | null;
  showToast: (message: string) => void;
  onBack: () => void;
}) {
  const [handover, setHandover] = useState<ApiHandover | null>(null);
  const [loadedHandoverId, setLoadedHandoverId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<{ id: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const canLoad = Boolean(session && apiConfigured && session.token !== "campusfind-demo-session" && handoverId);
  const loading = canLoad && loadedHandoverId !== handoverId;
  const awaitingPickup = Boolean(handover?.pickupHours && !handover.completedAt);

  useEffect(() => {
    if (!canLoad || !session || !handoverId) return;
    let active = true;
    void getMyHandover(session.token, handoverId).then((item) => {
      if (!active) return;
      setHandover(item);
    }).catch((issue) => {
      if (active) setLoadError({ id: handoverId, message: issue instanceof Error ? issue.message : "The handover could not be loaded." });
    }).finally(() => {
      if (active) setLoadedHandoverId(handoverId);
    });
    return () => { active = false; };
  }, [session, handoverId, canLoad, revision]);

  useEffect(() => {
    if (!session || !handoverId || !awaitingPickup) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setRevision(value => value + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [session, handoverId, awaitingPickup]);

  async function confirm(party: "finder" | "owner") {
    if (!session || !handover) return;
    setBusy(true);
    setError("");
    try {
      const result = await confirmHandover(session.token, handover._id, party);
      setHandover({
        ...handover,
        finderConfirmedAt: result.finderConfirmedAt,
        ownerConfirmedAt: result.ownerConfirmedAt,
        completedAt: result.completedAt,
      });
      showToast(result.completedAt ? "Both parties confirmed the handover" : "Your confirmation has been recorded");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Your confirmation could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!canLoad) return <main className="mobile-page handover-page"><CompactHeader title="Safe handover" onBack={onBack} /><div className="empty-workflow"><span><PackageCheck size={24} /></span><h1>Handover unavailable</h1><p>Sign in with an account linked to this handover.</p><button type="button" className="primary-app-button" onClick={onBack}>Back to alerts</button></div></main>;
  if (loading) return <main className="mobile-page handover-page"><CompactHeader title="Safe handover" onBack={onBack} /><p className="workflow-note">Loading handover details…</p></main>;
  if (!handover || handover._id !== handoverId) return <main className="mobile-page handover-page"><CompactHeader title="Safe handover" onBack={onBack} /><div className="empty-workflow"><span><PackageCheck size={24} /></span><h1>Handover unavailable</h1><p>{loadError?.id === handoverId ? loadError.message : "This handover could not be found."}</p><button type="button" className="primary-app-button" onClick={onBack}>Back to alerts</button></div></main>;

  const ownerId = typeof handover.claim.claimant === "string"
    ? handover.claim.claimant
    : handover.claim.claimant._id || handover.claim.claimant.id;
  const finderId = reportOwnerId(handover.claim.match.foundReport);
  const party = session?.user.id === ownerId ? "owner" : session?.user.id === finderId ? "finder" : null;
  const confirmedAt = party === "owner" ? handover.ownerConfirmedAt : party === "finder" ? handover.finderConfirmedAt : null;
  const scheduledFor = new Intl.DateTimeFormat("en-NG", { dateStyle: "full", timeStyle: "short", timeZone: campusTimeZone }).format(new Date(handover.scheduledFor));

  return <main className="mobile-page handover-page">
    <CompactHeader title={handover.pickupHours ? "Campus pickup" : "Safe handover"} onBack={onBack} />
    <section className="handover-card">
      <span className="handover-icon"><PackageCheck size={23} /></span>
      <p className="micro-label">{handover.completedAt ? "Transfer complete" : "Approved ownership claim"}</p>
      <h1>{handover.claim.match.foundReport.title}</h1>
      <p className="handover-item-meta">{handover.claim.match.foundReport.category} · {handover.claim.match.foundReport.location.label}</p>
      <div className="handover-detail"><small>{handover.pickupHours ? "Pickup desk" : "Meet at"}</small><strong>{handover.handoverPoint}</strong></div>
      {handover.pickupHours ? <>
        <div className="handover-detail"><small>Collection hours</small><strong>{handover.pickupHours}</strong></div>
        {handover.completedAt ? <p className="handover-complete">Campus staff confirmed collection.</p>
          : party === "owner" && session ? <PickupAccess key={handover._id} token={session.token} id={handover._id} onCollected={() => setRevision(value => value + 1)} />
            : <p className="workflow-note">Campus staff will confirm the return when the owner collects the item.</p>}
      </> : <>
      <div className="handover-detail"><small>Scheduled · campus time</small><strong><time dateTime={handover.scheduledFor}>{scheduledFor}</time></strong></div>
      <div className="handover-confirmations"><span><b>Owner</b><small>{handover.ownerConfirmedAt ? "Confirmed" : "Waiting"}</small></span><span><b>Finder</b><small>{handover.finderConfirmedAt ? "Confirmed" : "Waiting"}</small></span></div>
      {handover.completedAt ? <p className="handover-complete">Both parties confirmed this return.</p> : party && !confirmedAt ? <button type="button" className="primary-app-button" disabled={busy} onClick={() => void confirm(party)}>{busy ? "Saving…" : party === "owner" ? "Confirm I received it" : "Confirm I handed it over"}</button> : party ? <p className="handover-complete">Your confirmation is recorded. The other person must confirm to close the case.</p> : <p className="workflow-note">Only the owner and finder can confirm this return.</p>}
      </>}
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <div className="handover-code"><small>Handover reference</small><strong>{handover.auditCode}</strong></div>
    </section>
  </main>;
}
