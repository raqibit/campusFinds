"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, EyeOff, LockKeyhole } from "lucide-react";
import { apiConfigured, listAdminForumFlags, reviewAdminForumFlag, statusPhotoUrl, type ApiCampusStatus, type ApiForumFlag, type ApiForumReply, type ApiForumThread, type ApiSession } from "@/lib/api";
import { campusRooms } from "@/server/src/config/chat";

export default function ForumModerationQueue({ session, showToast }: { session: ApiSession | null; showToast: (message: string) => void }) {
  const [flags, setFlags] = useState<ApiForumFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!session || !apiConfigured || session.token === "campusfind-demo-session") return;
    let active = true;
    void listAdminForumFlags(session.token).then((items) => {
      if (active) setFlags(items);
    }).catch((issue) => {
      if (active) setError(issue instanceof Error ? issue.message : "Community reports could not be loaded.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [session]);

  async function decide(flag: ApiForumFlag, action: "dismiss" | "hide" | "lock") {
    if (!session) return;
    const reviewNote = (notes[flag._id] || "").trim();
    if (reviewNote.length < 3) {
      setError("Add a short reason before recording a moderation decision.");
      return;
    }
    setBusyId(flag._id);
    setError("");
    try {
      await reviewAdminForumFlag(session.token, flag._id, { action, reviewNote });
      setFlags((items) => items.filter((item) => item._id !== flag._id));
      showToast(action === "dismiss" ? "Community report dismissed" : action === "lock" ? "Discussion locked" : "Community content hidden");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The moderation decision could not be saved.");
    } finally {
      setBusyId(null);
    }
  }

  return <section className="forum-admin-queue">
    <div className="forum-section-heading"><h2>Community reports</h2><span>{flags.length} open</span></div>
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {loading ? <p className="workflow-note">Loading community reports…</p> : flags.length === 0 ? <p className="workflow-note">No community reports need review.</p> : flags.map((flag) => {
      const target = flag.target;
      const thread = flag.targetType === "thread" ? target as ApiForumThread | null : null;
      const reply = flag.targetType === "reply" ? target as ApiForumReply | null : null;
      const status = flag.targetType === "status" ? target as Pick<ApiCampusStatus, "id" | "body" | "hasPhoto"> | null : null;
      const message = flag.targetType === "room_message" ? target as { room: string; body: string } | null : null;
      const reporter = typeof flag.reporter === "string" ? "CampusFind student" : flag.reporter.fullName;
      return <article className="forum-flag-card" key={flag._id}>
        <div className="forum-flag-heading"><span><AlertTriangle size={16} /></span><div><strong>{flag.reason.replaceAll("_", " ")}</strong><small>Reported by {reporter} · {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(flag.createdAt))}</small></div></div>
        {thread ? <>{thread.title && <h2>{thread.title}</h2>}<p>{thread.body}</p></> : reply ? <p>{reply.body}</p> : status ? <>
          <h3>Campus status</h3>
          {status.body && <p>{status.body}</p>}
          {status.hasPhoto && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="status-moderation-photo" src={statusPhotoUrl(status.id)} alt="Reported status photo" loading="lazy" />
          )}
        </> : message ? <><h3>{campusRooms.find(room => room.id === message.room)?.title ?? "Campus room"}</h3><p>{message.body}</p></>
          : <p>The reported content has expired or been removed.</p>}
        {flag.details && <small className="forum-flag-reason">Report details: {flag.details}</small>}
        <label><span>Decision reason</span><input value={notes[flag._id] || ""} onChange={(event) => setNotes((current) => ({ ...current, [flag._id]: event.target.value }))} minLength={3} maxLength={500} placeholder="Explain the moderation decision" /></label>
        <div className="forum-admin-actions"><button type="button" onClick={() => void decide(flag, "dismiss")} disabled={busyId === flag._id}><Check size={14} />Dismiss</button>{flag.targetType === "thread" && <button type="button" onClick={() => void decide(flag, "lock")} disabled={busyId === flag._id}><LockKeyhole size={14} />Lock</button>}<button type="button" className="danger" onClick={() => void decide(flag, "hide")} disabled={busyId === flag._id}><EyeOff size={14} />Hide content</button></div>
      </article>;
    })}
  </section>;
}
