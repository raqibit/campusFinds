import { useEffect, useRef, useState } from "react";
import { ChevronRight, LockKeyhole, RefreshCw } from "lucide-react";
import { CompactHeader } from "./campusfind-ui";
import { LiveChat } from "./chat-view";
import {
  ApiRequestError,
  getPublicReport,
  listMyReports,
  uploadFile,
  type ApiReport,
  type ApiSession,
} from "@/lib/api";
import {
  caseProof,
  caseTime,
  changeDirect,
  listDirect,
  nextStep,
  readDirect,
  type CaseRow,
  type Destination,
  type DirectCase,
} from "@/lib/direct";
import styles from "./direct.module.css";

export function DirectList({
  session,
  report,
  review = false,
  onOpen,
  query = "",
  unread = false,
}: {
  session: ApiSession;
  report?: string;
  review?: boolean;
  onOpen: (id: string) => void;
  query?: string;
  unread?: boolean;
}) {
  const [items, setItems] = useState<CaseRow[]>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.hidden) return;
      void listDirect(session.token, controller.signal, report, review)
        .then((result) => {
          if (!controller.signal.aborted) {
            setItems(result.data);
            setError("");
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setError("Cases couldn’t load.");
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 20000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [session.token, report, review, reload]);
  const rows = items?.filter(
    (item) =>
      item.title.toLowerCase().includes(query.toLowerCase()) &&
      (!unread ||
        item.unread ||
        (item.mine && item.contact === "pending") ||
        (item.claimant && item.claim === "more")),
  );
  return (
    <section className={styles.list} aria-label={review ? "Staff review queue" : "Private cases"}>
      <h2>{review ? "Staff review queue" : "Private cases"}</h2>
      {error ? (
        <button type="button" onClick={() => setReload((n) => n + 1)}>
          {error} Retry
        </button>
      ) : !rows ? (
        <p>Loading cases…</p>
      ) : !rows.length ? (
        <p>No matching private cases.</p>
      ) : (
        rows.map((row) => (
          <button key={row.id} type="button" onClick={() => onOpen(row.id)}>
            <span>
              <strong>{row.title}</strong>
              {review && row.reviewSince && <small>In review since {caseTime(row.reviewSince)}</small>}
              <small>
                {row.unread ? "Unread message · " : ""}
                {nextStep(row)}
              </small>
              <small>
                {caseTime(row.updated)} · #{row.id.slice(-6)}
              </small>
            </span>
            <ChevronRight size={18} aria-hidden />
          </button>
        ))
      )}
    </section>
  );
}

type Mode = "track" | "request" | "lead" | "claim" | "chat" | "observation";
interface Props {
  session: ApiSession;
  destination: Destination;
  onBack: () => void;
  changed: () => void;
  showToast: (message: string) => void;
}
export function DirectView({ session, destination, onBack, changed, showToast }: Props) {
  const { report, id, intent } = destination;
  const [item, setItem] = useState<DirectCase>();
  const [mode, setMode] = useState<Mode>(intent);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [possession, setPossession] = useState(intent === "lead" ? "sighting" : "held");
  const [message, setMessage] = useState(
    intent === "lead"
      ? ""
      : report?.type === "lost"
        ? "I may have found your item. Can we verify it through CampusFind?"
        : "I think this is mine. I’ll send the identifying details privately for review.",
  );
  const [detail, setDetail] = useState("");
  const [proof, setProof] = useState<File>();
  const [links, setLinks] = useState<ApiReport[]>();
  const [pin, setPin] = useState("");
  const uploaded = useRef<{ file: File; key: string } | null>(null);
  useEffect(() => {
    if (!pin) return;
    const timer = window.setTimeout(() => setPin(""), 600000);
    const clear = () => {
      if (document.hidden) setPin("");
    };
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [pin]);
  const lock = useRef(false);
  const command = useRef<{ action: string; id: string } | undefined>(undefined);
  const token = session.token;
  const currentId = item?.id ?? id;
  const isFound = (item?.type ?? report?.type) === "found";
  const tracking = mode === "track";
  const verifying = mode === "claim" || mode === "observation";
  const open = (next: Mode) => {
    // Sending chat messages advances the version used for a private submission.
    if (mode === "chat") setRefresh((n) => n + 1);
    setMode(next);
    setError("");
    setNote("");
    setPin("");
  };
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      let target = currentId;
      if (!target && report) {
        await getPublicReport(report.id, signal);
        const result = await listDirect(token, signal, report.id);
        target = result.data.find((row) => !row.mine)?.id;
      }
      if (target) {
        const c = (await readDirect(token, target, signal)).data;
        if (signal.aborted || lock.current) return;
        setItem((current) => (current && current.revision > c.revision ? current : c));
        if (c.claim !== "approved" || c.outcome !== "open") setPin("");
        setMode((previous) => {
          if (previous === "chat" && (!c.canContact || c.contact !== "accepted")) return "track";
          if (c.outcome !== "open") return "track";
          if (previous === "claim" && (!c.claimant || !["none", "more"].includes(c.claim))) return "track";
          if ((previous === "request" || previous === "lead") && c.contact !== "none") return "track";
          return previous;
        });
      }
      if (!signal.aborted) {
        setChecked(true);
        setLoading(false);
        setError("");
      }
    }
    const run = () =>
      void load().catch((e) => {
        if (!signal.aborted) {
          setError(e.message);
          setLoading(false);
        }
      });
    run();
    return () => controller.abort();
  }, [currentId, report, token, refresh]);
  useEffect(() => {
    if (!currentId || !tracking) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !lock.current) setRefresh((r) => r + 1);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [currentId, tracking]);

  async function act(action: string, fields: Record<string, unknown> = {}) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNote("");
    setPin("");
    if (command.current?.action !== action) command.current = { action, id: crypto.randomUUID() };
    try {
      let proofKey: string | undefined;
      if (proof && ["claim", "observation"].includes(action)) {
        if (uploaded.current?.file !== proof) {
          const { key } = await uploadFile(token, proof, "claim-evidence");
          uploaded.current = { file: proof, key };
        }
        proofKey = uploaded.current.key;
      }
      const result = await changeDirect(token, currentId ?? "report/" + report!.id, {
        command: command.current.id,
        revision: item?.revision,
        action,
        ...fields,
        proof: proofKey,
      });
      command.current = undefined;
      uploaded.current = null;
      setItem(result.data);
      setMode(action === "accept" ? "chat" : "track");
      setProof(undefined);
      setDetail("");
      if (result.pin) setPin(result.pin);
      if (action === "request") setNote("Request sent. You can follow it in Activity.");
      if (action === "claim") setNote("Claim submitted. Track this case in Activity.");
      changed();
    } catch (e) {
      if (e instanceof ApiRequestError && (e.status === 422 || e.status === 409)) {
        command.current = undefined;
        if ((action === "collect" || e.status === 409) && currentId) {
          const latest = await readDirect(token, currentId).catch(() => null);
          if (latest) setItem(latest.data);
        }
      }
      setError(e instanceof Error ? e.message : "Try again.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  function btn(label: string, action: string, primary = false) {
    return (
      <button
        type="button"
        disabled={busy}
        className={primary ? "primary-app-button" : "secondary-app-button"}
        onClick={() => void act(action)}
      >
        {label}
      </button>
    );
  }
  function move(value: string) {
    setDetail(value);
    open(item?.finder ? "observation" : "claim");
  }
  if (!loading && item && mode === "chat" && item.contact === "accepted" && item.canContact) {
    return (
      <LiveChat
        session={session}
        address={{ kind: "direct", id: item.id }}
        onBack={() => {
          open("track");
        }}
        showToast={showToast}
        caseTitle={item.title}
        onProof={
          !item.lead && item.claim !== "approved" && (item.finder || ["none", "more"].includes(item.claim))
            ? move
            : undefined
        }
      />
    );
  }
  const title = verifying
    ? "Verify privately"
    : tracking
      ? "Track case"
      : mode === "lead"
        ? "Share a lead"
        : "Private request";
  const canReview = item?.staff && item.assigned;
  const closed = item?.outcome !== "open";
  return (
    <main className={"mobile-page " + styles.page}>
      <CompactHeader title={title} onBack={item && !tracking ? () => open("track") : onBack} backDisabled={busy} />
      <header className={styles.subject}>
        <LockKeyhole aria-hidden size={22} />
        <div>
          <small>
            {isFound ? "Found" : "Lost"} {item && " · Case #" + item.id.slice(-6)}
          </small>
          <h1>{item?.title ?? report?.title ?? "Private case"}</h1>
          {report && <p>{report.location}</p>}
        </div>
      </header>
      {error && (
        <p role="alert" className="workflow-error">
          {error}{" "}
          <button type="button" onClick={() => setRefresh((n) => n + 1)}>
            Refresh
          </button>
        </p>
      )}
      {note && (
        <p role="status" className="workflow-note">
          {note}{" "}
          {note.startsWith("Claim submitted") && (
            <button
              type="button"
              className="secondary-app-button"
              onClick={() => {
                open("track");
                setRefresh((n) => n + 1);
                document.getElementById("case-progress")?.focus();
              }}
            >
              Track case
            </button>
          )}
        </p>
      )}
      {loading ? (
        <p role="status">Checking access…</p>
      ) : !checked ? null : !tracking && !verifying ? (
        <form
          className="mobile-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            void act("request", {
              message,
              possession: mode === "lead" ? "sighting" : isFound ? undefined : possession,
              desk: form.get("desk") || undefined,
              detail: form.get("detail") || undefined,
            });
          }}
        >
          {!isFound && mode !== "lead" && (
            <fieldset className={styles.choices}>
              <legend>Do you have the item?</legend>
              {[
                ["held", "I have it"],
                ["reported", "I left it at a desk"],
                ["sighting", "I only saw it"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={possession === value}
                  onClick={() => setPossession(value)}
                >
                  {label}
                </button>
              ))}
            </fieldset>
          )}
          {possession === "reported" && (
            <label>
              Desk name
              <input required name="desk" maxLength={120} />
              <small>Staff must confirm receipt.</small>
            </label>
          )}
          <label>
            Message to {isFound ? "finder" : "poster"}
            <textarea
              required
              maxLength={1000}
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <p>
            Only the poster sees this message. Wait for acceptance before sending more. Keep identifying details in
            private verification.
          </p>
          {!isFound && possession !== "sighting" && (
            <label>
              Private observation for staff (optional)
              <textarea name="detail" rows={2} maxLength={1000} />
            </label>
          )}
          {isFound && mode !== "lead" && (
            <button
              type="button"
              className="secondary-app-button"
              onClick={() => {
                move(message);
                setMessage("");
              }}
            >
              Move to private proof
            </button>
          )}
          <button className="primary-app-button" disabled={busy || !message.trim()}>
            Send privately
          </button>
        </form>
      ) : verifying ? (
        <form
          className="mobile-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const date = (field: string) =>
              form.get(field) ? new Date(String(form.get(field))).toISOString() : undefined;
            void act(mode, {
              detail,
              place: form.get("place") || undefined,
              when: date("when"),
              noticedAt: date("noticedAt"),
              foundAt: date("foundAt"),
              mark: form.get("mark") || undefined,
              linked: form.get("linked") || undefined,
              staffCheck: form.has("staffCheck"),
            });
          }}
        >
          <p>
            Only you and an assigned campus reviewer can see these answers. Never send a password, PIN or full card
            number.
          </p>
          {item?.evidence.map((e) => (
            <p key={e.ref}>
              {caseTime(e.at)} · {e.detail}
            </p>
          ))}
          <label>
            {mode === "claim" ? "What would only the owner know?" : "Private observation"}
            <textarea rows={4} maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} />
          </label>
          <label>
            Private photo or receipt (optional)
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setProof(e.target.files?.[0])}
            />
          </label>
          <details>
            <summary>Additional private details (optional)</summary>
            <label>
              Distinctive mark
              <input name="mark" maxLength={150} />
            </label>
            {mode === "claim" ? (
              <label>
                First noticed missing
                <input name="noticedAt" type="datetime-local" />
              </label>
            ) : (
              <label>
                When you found it
                <input name="foundAt" type="datetime-local" />
              </label>
            )}
          </details>
          {mode === "claim" && (
            <>
              <label>
                Last seen at (optional)
                <input name="place" maxLength={150} />
              </label>
              <label>
                Last seen time (optional)
                <input name="when" type="datetime-local" />
              </label>
              {isFound &&
                !item?.linked &&
                (!links ? (
                  <button
                    type="button"
                    className="secondary-app-button"
                    onClick={() =>
                      void listMyReports(token, { type: "lost", active: true })
                        .then((r) => setLinks(r.data))
                        .catch((e) => setError(e.message))
                    }
                  >
                    Link my existing report
                  </button>
                ) : (
                  <label>
                    Optional lost report
                    <select name="linked">
                      <option value="">No link</option>
                      {links.map((r) => (
                        <option key={r._id} value={r._id}>
                          {r.title}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              <label className={styles.check}>
                <input type="checkbox" name="staffCheck" /> Request a staff check if you have no proof
              </label>
            </>
          )}
          <button className="primary-app-button" disabled={busy}>
            {mode === "claim" ? "Send for review" : "Save observation"}
          </button>
        </form>
      ) : (
        item && (
          <>
            <div className={styles.line}>
              <h2 id="case-progress" tabIndex={-1}>
                {nextStep(item)}
              </h2>
              <button type="button" aria-label="Refresh case" onClick={() => setRefresh((n) => n + 1)}>
                <RefreshCw size={18} />
              </button>
            </div>
            <small>
              {caseTime(item.completed ?? item.updated)} ·{" "}
              {item.outcome === "returned"
                ? "Collected · receipt #" + item.id.slice(-6)
                : item.custody === "reported"
                  ? "Desk receipt unconfirmed"
                  : item.custody === "desk"
                    ? "At campus desk"
                    : item.custody === "held"
                      ? "With finder"
                      : "Custody unconfirmed"}
            </small>
            {item.request && <blockquote>{item.request}</blockquote>}
            {item.staff && !item.taken && btn("Assign to me", "assign", true)}
            {item.staff && item.taken && !canReview && <p>Another reviewer is assigned.</p>}
            {canReview && <StaffReview item={item} token={token} act={act} busy={busy} />}
            {!closed && !item.staff && (
              <>
                {item.contact === "pending" && item.mine && item.canContact && (
                  <>
                    {btn("Accept and reply", "accept", true)}
                    {btn("Decline", "decline")}
                  </>
                )}
                {item.contact === "accepted" && item.canContact && (
                  <button type="button" className="primary-app-button" onClick={() => open("chat")}>
                    Continue chat
                  </button>
                )}
                {item.contact === "none" && !item.mine && item.canContact && (
                  <button type="button" className="secondary-app-button" onClick={() => open("request")}>
                    {isFound ? "Message finder" : "Message poster"}
                  </button>
                )}
                {item.witness && (
                  <button
                    type="button"
                    className="secondary-app-button"
                    onClick={() => {
                      if (window.confirm("Change your recorded role for this case?")) void act("role");
                    }}
                  >
                    {isFound ? "I may be the owner" : "I now have the item"}
                  </button>
                )}
                {!item.lead && item.claimant && ["none", "more"].includes(item.claim) && (
                  <button type="button" className="secondary-app-button" onClick={() => open("claim")}>
                    {item.claim === "more" ? "Add evidence" : "Verify privately"}
                  </button>
                )}
                {item.claim === "more" && item.claimant && (
                  <p>Please add another detail that was not visible in the post.</p>
                )}
                {item.claim === "rejected" && item.claimant && btn("Appeal to campus staff", "appeal")}
                {item.finder && item.claim !== "approved" && (
                  <>
                    <p>Keep the item safe while staff check the claim.</p>
                    <button type="button" className="secondary-app-button" onClick={() => open("observation")}>
                      Add a private observation
                    </button>
                    {item.custody !== "desk" && (
                      <>
                        {item.custody !== "held" && btn("Confirm custody", "custody")}
                        <form
                          className="mobile-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void act("custody", { desk: new FormData(e.currentTarget).get("desk") });
                          }}
                        >
                          <label>
                            Desk name
                            <input name="desk" required maxLength={120} />
                          </label>
                          <button disabled={busy} className="secondary-app-button">
                            Arrange desk drop-off
                          </button>
                        </form>
                      </>
                    )}
                  </>
                )}
                {item.claim === "approved" && (
                  <>
                    <p>
                      {item.point} · {item.scheduled && caseTime(item.scheduled)}
                    </p>
                    {item.custody === "desk" ? (
                      item.claimant && (
                        <>
                          {btn("Show collection code", "code")}
                          {pin && (
                            <p role="status">
                              Show only to desk staff. Valid for ten minutes. <strong>{pin}</strong>
                            </p>
                          )}
                        </>
                      )
                    ) : (
                      <>
                        <p>Confirm only after inspecting or transferring the item in person.</p>
                        {item.finder && !item.released && btn("I handed it over", "handed")}
                        {item.claimant && !item.received && btn("I received it", "received")}
                      </>
                    )}
                  </>
                )}
                <details>
                  <summary>Safety and case options</summary>
                  {item.contact !== "blocked" && btn("Block contact", "block")}
                  {item.claim !== "disputed" &&
                    btn(item.claim === "approved" ? "Something went wrong" : "Report a concern", "dispute")}
                  {!item.released && !item.received && !item.point && (
                    <>
                      {item.claim === "none" && btn("Wrong item", "wrong")}
                      {(item.claim === "none" ||
                        (item.claimant && item.claim !== "disputed" && item.claim !== "approved")) &&
                        btn("Withdraw", "withdraw")}
                    </>
                  )}
                </details>
              </>
            )}
            <details>
              <summary>Case history</summary>
              {item.history.map((h, i) => (
                <p key={i}>
                  {caseTime(h.at)} · {h.action} {h.reason}
                </p>
              ))}
            </details>
          </>
        )
      )}
    </main>
  );
}

function StaffReview({
  item,
  token,
  act,
  busy,
}: {
  item: DirectCase;
  token: string;
  busy: boolean;
  act: (action: string, fields?: Record<string, unknown>) => Promise<void>;
}) {
  const [error, setError] = useState("");
  return (
    <section className={styles.staff}>
      <h2>Private review</h2>
      <div className={styles.accounts}>
        {["Owner", "Finder"].map((party) => (
          <div key={party}>
            <strong>{party}</strong>
            {item.evidence
              .filter((e) => e.party === party)
              .map((e) => (
                <article key={e.ref}>
                  <small>
                    #{e.version} · {caseTime(e.at)} · {e.source}
                  </small>
                  <p>
                    {e.detail || "No detail"} {e.mark}
                  </p>
                  <p>
                    {e.place} {e.when && "Last seen · " + caseTime(e.when)}
                  </p>
                  {e.noticedAt && <p>Noticed missing · {caseTime(e.noticedAt)}</p>}
                  {e.foundAt && <p>Found · {caseTime(e.foundAt)}</p>}
                  <small>
                    {e.shared ? "Shared wording" : e.afterContact ? "After contact" : "Before contact"} · Public at
                    submission · {e.publicFacts} · {e.photoCount} photos
                  </small>
                  {e.hasProof && (
                    <button
                      type="button"
                      className="secondary-app-button"
                      onClick={() =>
                        void caseProof(token, item.id, e.ref)
                          .then((r) => window.location.assign(r.data.url))
                          .catch((issue) => setError(issue.message))
                      }
                    >
                      Inspect proof
                    </button>
                  )}
                </article>
              ))}
          </div>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <p>
        Compare the originals. Public, copied or uncertain clues need an independent check. Never release on this
        comparison alone.
      </p>
      {item.comparison?.map((f) => (
        <div className={styles.line} key={f.field}>
          {f.field} <small>{f.source}</small>
          <strong>{f.result}</strong>
        </div>
      ))}
      <form
        className="mobile-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
          if (!action) return;
          void act(action, {
            reason: form.get("reason"),
            point: form.get("point") || undefined,
            desk: form.get("desk") || undefined,
            scheduled: form.get("scheduled") ? new Date(String(form.get("scheduled"))).toISOString() : undefined,
            code: form.get("code") || undefined,
          });
        }}
      >
        <label>
          Private decision reason
          <textarea name="reason" required minLength={5} maxLength={800} />
        </label>
        {item.custody !== "desk" && !item.released && !item.received && (
          <>
            <label>
              Desk receiving item
              <input name="desk" maxLength={120} defaultValue={item.desk} />
            </label>
            <button className="secondary-app-button" disabled={busy} value="intake">
              Confirm physical receipt
            </button>
          </>
        )}
        {item.claim === "disputed" && (item.released || item.received) && (
          <button className="secondary-app-button" disabled={busy} value="release">
            Reset disputed collection
          </button>
        )}
        {!item.released && !item.received && (
          <>
            <label>
              Public meeting point
              <input name="point" maxLength={120} defaultValue={item.point} />
            </label>
            <label>
              Collection time
              <input name="scheduled" type="datetime-local" />
            </label>
            {item.claim === "approved" ? (
              <>
                <button className="secondary-app-button" disabled={busy} value="schedule">
                  Reschedule
                </button>
                <button className="secondary-app-button" disabled={busy} value="release">
                  Release reservation
                </button>
                {item.custody === "desk" && (
                  <>
                    <label>
                      Owner’s collection code
                      <input inputMode="numeric" name="code" maxLength={6} />
                    </label>
                    <button className="primary-app-button" disabled={busy} value="collect">
                      Verify and record collection
                    </button>
                  </>
                )}
              </>
            ) : (
              item.claim !== "more" && (
                <>
                  <button className="primary-app-button" disabled={busy} value="more">
                    Request independent evidence
                  </button>
                  <button className="secondary-app-button" disabled={busy} value="reject">
                    Decline with review record
                  </button>
                  <button className="secondary-app-button" disabled={busy} value="approve">
                    Approve for handover
                  </button>
                </>
              )
            )}
          </>
        )}
      </form>
    </section>
  );
}
