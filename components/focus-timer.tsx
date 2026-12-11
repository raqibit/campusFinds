import { useEffect, useState } from "react";
import { Pause, Play, Timer } from "lucide-react";
import { logStudySession } from "@/lib/api";
import { campusTimeZone } from "@/lib/campus";
import { studyActivities, type StudyActivity } from "@/server/src/config/study-tracker";

type FocusSession = { id: string; activity: StudyActivity; elapsed: number; startedAt: number | null; savedDay?: string };
const minute = 60_000;
const maxElapsed = 720 * minute;
const campusDay = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: campusTimeZone });
const labels: Record<StudyActivity, string> = { reading: "Reading", revision: "Revision", assignment: "Assignments" };

function readFocus(storageKey: string): FocusSession | null {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) || "null") as FocusSession | null;
    if (!value || typeof value.id !== "string" || !studyActivities.includes(value.activity) || !Number.isFinite(value.elapsed) || value.elapsed < 0) return null;
    if (value.startedAt !== null && !Number.isFinite(value.startedAt)) return null;
    return value;
  } catch { return null; }
}

function elapsedAt(session: FocusSession | null, now: number) {
  return session ? Math.min(maxElapsed, session.elapsed + (session.startedAt === null ? 0 : Math.max(0, now - session.startedAt))) : 0;
}

function formatTimer(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map(value => String(value).padStart(2, "0")).join(":");
}

export function FocusTimer({ token, accountId, onSaved }: { token: string; accountId: string; onSaved: () => void }) {
  const storageKey = `campusfind.focus-timer.${accountId}`;
  const [draft, setDraft] = useState(() => readFocus(storageKey));
  const [activity, setActivity] = useState<StudyActivity>(draft?.activity ?? "reading");
  const [clock, setClock] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [error, setError] = useState("");
  const running = draft?.startedAt != null;
  const elapsed = elapsedAt(draft, clock);
  const minutes = Math.floor(elapsed / minute);

  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(interval);
  }, [running]);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === storageKey) { setDraft(readFocus(storageKey)); setClock(Date.now()); }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  function store(next: FocusSession | null) {
    setDraft(next);
    setClock(Date.now());
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch { /* The timer stays available in this view. */ }
  }

  async function save() {
    if (!draft || busy) return;
    const ending = new Date();
    const duration = elapsedAt(draft, ending.getTime());
    if (duration < minute) return;
    const day = draft.savedDay ?? campusDay.format(ending);
    store({ ...draft, elapsed: duration, startedAt: null, savedDay: day });
    setBusy(true);
    setError("");
    try {
      await logStudySession(token, { submissionId: draft.id, activity: draft.activity, minutes: Math.floor(duration / minute), day, note: "Focus session" });
      const latest = readFocus(storageKey);
      if (latest && latest.id !== draft.id) setDraft(latest);
      else store(null);
      onSaved();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Your timer session could not be saved."); }
    finally { setBusy(false); }
  }

  return <section className="study-tracker-panel focus-panel" aria-labelledby="focus-heading">
    <div className="study-tracker-heading"><h2 id="focus-heading">Focus timer</h2><Timer size={20} aria-hidden="true" /></div>
    {draft ? <>
      <p className="focus-clock"><span role="timer" aria-label="Elapsed focus time">{formatTimer(elapsed)}</span><small>{labels[draft.activity]} · {running && elapsed < maxElapsed ? "Running" : "Paused"}</small></p>
      <div className="study-group-actions">
        {!draft.savedDay && elapsed < maxElapsed && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => {
          const now = Date.now();
          store({ ...draft, elapsed: elapsedAt(draft, now), startedAt: running ? null : now });
        }}>{running ? <><Pause size={16} aria-hidden="true" /> Pause</> : <><Play size={16} aria-hidden="true" /> Resume</>}</button>}
        <button type="button" className="primary-app-button" disabled={busy || minutes < 1} onClick={() => void save()}>{busy ? "Saving…" : "Save focus session"}</button>
        <button type="button" className="forum-text-button" disabled={busy} onClick={() => setDiscarding(true)}>Discard</button>
      </div>
      {discarding && <div className="study-group-confirm"><p>Discard this timer session?</p>
        <button type="button" className="student-danger-button" disabled={busy} onClick={() => { store(null); setDiscarding(false); setError(""); }}>Discard session</button>
        <button type="button" className="secondary-app-button" onClick={() => setDiscarding(false)}>Keep timer</button></div>}
    </> : <div className="study-group-actions focus-start">
      <label><span id="focus-activity-label">Activity</span><select aria-labelledby="focus-activity-label" value={activity} onChange={event => setActivity(event.target.value as StudyActivity)}>
        {studyActivities.map(kind => <option key={kind} value={kind}>{labels[kind]}</option>)}</select></label>
      <button type="button" className="primary-app-button" onClick={() => store({ id: crypto.randomUUID(), activity, elapsed: 0, startedAt: Date.now() })}><Play size={16} aria-hidden="true" /> Start timer</button>
    </div>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>;
}
