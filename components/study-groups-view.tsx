import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, BookOpen, CalendarDays, MapPin, Plus, UsersRound } from "lucide-react";
import { CompactHeader, Pagination } from "@/components/campusfind-ui";
import { campusTimeOffset, campusTimeZone } from "@/lib/campus";
import { downloadStudyGroupCalendar } from "@/lib/study-calendar";
import {
  changeStudyGroup, createStudyGroup, getStudyGroup, listStudyGroups, publishCampusStatus, setStudyGroupMembership,
  type ApiStudyGroup, type StudyGroupMeeting,
} from "@/lib/api";

const meetingDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: campusTimeZone });
const meetingField = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: campusTimeZone });

function MeetingDetails({ group }: { group: ApiStudyGroup }) {
  return <div className="study-group-details">
    <span><CalendarDays size={16} aria-hidden="true" /><time dateTime={group.scheduledFor}>{meetingDate.format(new Date(group.scheduledFor))} campus time</time></span>
    <span><MapPin size={16} aria-hidden="true" />{group.location}</span>
    <span><UsersRound size={16} aria-hidden="true" />{group.capacity ? `${group.participants} of ${group.capacity} places filled` : `${group.participants} joined`}</span>
  </div>;
}

function StudyGroupEditor({ token, initial, onBack, onSaved }: { token: string; initial?: ApiStudyGroup; onBack: () => void; onSaved: (group: ApiStudyGroup) => void }) {
  const [submissionId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const time = new Date(String(form.get("time")) + campusTimeOffset);
    if (!Number.isFinite(time.getTime()) || time.getTime() <= Date.now()) { setError("Choose a meeting time in the future."); return; }
    const capacity = String(form.get("capacity"));
    const input: StudyGroupMeeting = {
      title: String(form.get("title")), course: String(form.get("course")), location: String(form.get("location")),
      scheduledFor: time.toISOString(), capacity: capacity ? Number(capacity) : null,
    };
    setBusy(true);
    setError("");
    try {
      const saved = initial
        ? await changeStudyGroup(token, initial.id, { ...input, action: "edit", revision: initial.revision })
        : await createStudyGroup(token, { ...input, submissionId });
      onSaved(saved);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "The invitation could not be saved."); }
    finally { setBusy(false); }
  }

  return <>
    <CompactHeader title={initial ? "Edit study group" : "New study group"} onBack={onBack} backDisabled={busy} />
    <form className="mobile-form study-group-form" onSubmit={event => void submit(event)}>
      <fieldset disabled={busy}>
        <label><span>Study topic</span><input name="title" required minLength={4} maxLength={100} defaultValue={initial?.title} placeholder="Practice questions for calculus" /></label>
        <label><span>Course</span><input name="course" required minLength={2} maxLength={80} defaultValue={initial?.course} /></label>
        <label><span>Meeting spot</span><input name="location" required minLength={3} maxLength={100} defaultValue={initial?.location} /></label>
        <label><span>Date and time on campus</span><input name="time" required type="datetime-local" defaultValue={initial ? meetingField.format(new Date(initial.scheduledFor)).replace(" ", "T") : undefined} /></label>
        <label><span>Group size (optional)</span><input name="capacity" type="number" min={Math.max(2, initial?.participants ?? 0)} max={200} defaultValue={initial?.capacity ?? undefined} /></label>
      </fieldset>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <button className="primary-app-button" type="submit" disabled={busy}>{busy ? "Saving…" : initial ? "Save meeting changes" : "Post invitation"}</button>
    </form>
  </>;
}

function StudyGroupDetail({ token, id, onBack, showToast }: { token: string; id: string; onBack: () => void; showToast: (message: string) => void }) {
  const [group, setGroup] = useState<ApiStudyGroup>();
  const [openedAt] = useState(() => Date.now());
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const shareId = useRef<string>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    void getStudyGroup(token, id, controller.signal).then(value => {
      if (!controller.signal.aborted) { setGroup(value); setError(""); }
    }).catch(issue => { if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "This invitation could not be opened."); });
    return () => controller.abort();
  }, [id, retry, token]);

  async function update(action: "join" | "leave" | "share" | "cancel") {
    if (!group || busy) return;
    setError("");
    setBusy(true);
    try {
      if (action === "share") {
        shareId.current ??= crypto.randomUUID();
        await publishCampusStatus(token, { submissionId: shareId.current, studyGroupId: id, body: group.title, tone: "sage" });
        shareId.current = undefined;
        showToast("Invitation shared to Campus Status.");
      } else if (action === "cancel") {
        setGroup(await changeStudyGroup(token, id, { action: "cancel", revision: group.revision }));
        setConfirmCancel(false);
        showToast("Study group cancelled.");
      } else {
        setGroup(await setStudyGroupMembership(token, id, action === "join"));
        showToast(action === "join" ? "Study group added to your Activity." : "You left the study group.");
      }
    } catch (issue) { setError(issue instanceof Error ? issue.message : "This invitation could not be updated."); }
    finally { setBusy(false); }
  }

  if (editing && group) return <StudyGroupEditor token={token} initial={group} onBack={() => setEditing(false)} onSaved={value => {
    setGroup(value); setEditing(false); showToast("Study group updated. Members were notified.");
  }} />;
  const closed = group && (group.cancelledAt || Date.parse(group.scheduledFor) <= openedAt);
  return <>
    <CompactHeader title="Study group" onBack={onBack} backDisabled={busy} />
    {group ? <article className="study-group-card">
      <small>{group.course}</small><h1>{group.title}</h1><MeetingDetails group={group} />
      {closed ? <p role="status">{group.cancelledAt ? "The host cancelled this study group." : "This study group has ended."}</p> : <div className="study-group-actions">
        {group.isOrganizer ? <button type="button" className="primary-app-button" onClick={() => setEditing(true)} disabled={busy}>Edit meeting</button>
          : <button type="button" className={group.joined ? "secondary-app-button" : "primary-app-button"} onClick={() => void update(group.joined ? "leave" : "join")}
            disabled={busy || Boolean(!group.joined && group.capacity && group.participants >= group.capacity)}>{group.joined ? "Leave group" : "Join group"}</button>}
        {group.joined && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => void update("share")}>Share to Campus Status</button>}
        {group.joined && <button type="button" className="secondary-app-button" onClick={() => downloadStudyGroupCalendar(group)}><CalendarDays size={17} aria-hidden="true" /> Add to calendar</button>}
        {group.isOrganizer && !confirmCancel && <button type="button" className="forum-text-button" disabled={busy} onClick={() => setConfirmCancel(true)}>Cancel meeting</button>}
        {confirmCancel && <div className="study-group-confirm"><p>Cancel this meeting and notify the members who joined?</p>
          <button type="button" className="student-danger-button" disabled={busy} onClick={() => void update("cancel")}>Confirm cancellation</button>
          <button type="button" className="secondary-app-button" disabled={busy} onClick={() => setConfirmCancel(false)}>Keep meeting</button></div>}
      </div>}
    </article> : !error && <p className="workflow-note" role="status">Opening study group…</p>}
    {error && <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => setRetry(value => value + 1)}>Reload invitation</button></div>}
  </>;
}

export function StudyGroupsView({ token, mine, initialId, onBack, showToast }: {
  token: string; mine: boolean; initialId?: string; onBack: () => void; showToast: (message: string) => void;
}) {
  const [selected, setSelected] = useState(initialId);
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState(1);
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listStudyGroups>>>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (selected || creating) return;
    const controller = new AbortController();
    void listStudyGroups(token, page, mine, controller.signal).then(feed => {
      if (!controller.signal.aborted) { setResult(feed); setError(""); }
    }).catch(issue => { if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Study groups could not be loaded."); });
    return () => controller.abort();
  }, [attempt, creating, mine, page, selected, token]);

  return <main className="mobile-page study-groups-page">
    {selected ? <StudyGroupDetail key={selected} token={token} id={selected} showToast={showToast} onBack={initialId ? onBack : () => setSelected(undefined)} />
      : creating ? <StudyGroupEditor token={token} onBack={() => setCreating(false)} onSaved={group => {
        setCreating(false); setSelected(group.id); showToast("Study invitation posted.");
      }} /> : <>
        <CompactHeader title={mine ? "My study groups" : "Study groups"} onBack={onBack} />
        <div className="study-group-toolbar"><button type="button" className="primary-app-button" onClick={() => setCreating(true)}><Plus size={18} aria-hidden="true" /> New study group</button></div>
        {error ? <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => retry(value => value + 1)}>Try again</button></div>
          : result?.meta.page !== page ? <p className="workflow-note" role="status">Finding study groups…</p>
          : result.data.length ? <ul className="study-group-list">{result.data.map(group => <li className="study-group-card" key={group.id}>
            <small>{group.course}{group.isOrganizer ? " · Host" : group.joined ? " · Joined" : ""}</small><h2>{group.title}</h2>
            <MeetingDetails group={group} />
            <button type="button" className="secondary-app-button" onClick={() => setSelected(group.id)}>Open invitation <ArrowRight size={16} aria-hidden="true" /></button>
          </li>)}</ul> : <div className="forum-empty"><BookOpen size={22} aria-hidden="true" /><h3>{mine ? "No upcoming study groups" : "No study groups scheduled"}</h3><p>{mine ? "Groups you join or host will appear here." : "Post an invitation for your next reading or revision session."}</p></div>}
        {result && <Pagination label="Study groups pages" page={page} pageCount={Math.min(500, Math.ceil(result.meta.total / result.meta.limit))}
          onPage={next => { setError(""); setPage(next); }} />}
      </>}
  </main>;
}
