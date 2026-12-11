import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { BookOpen, Clock3, Plus, Target } from "lucide-react";
import { CompactHeader } from "@/components/campusfind-ui";
import { FocusTimer } from "@/components/focus-timer";
import { getStudyTracker, logStudySession, removeStudySession, saveStudyGoal, type StudyDay, type StudyTracker } from "@/lib/api";
import { studyActivities, type StudyActivity } from "@/server/src/config/study-tracker";

const activityLabels: Record<StudyActivity, string> = { reading: "Reading", revision: "Revision", assignment: "Assignments" };
const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const sumDay = (day: StudyDay) => studyActivities.reduce((sum, activity) => sum + day.minutes[activity], 0);

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

function WeekActivity({ tracker }: { tracker: StudyTracker }) {
  const highest = Math.max(tracker.goal, ...tracker.week.map(sumDay));
  return <section className="study-tracker-panel">
    <div className="study-tracker-heading"><h2>Last 7 days</h2><strong>{duration(tracker.week.reduce((sum, day) => sum + sumDay(day), 0))}</strong></div>
    <ul className="study-week" aria-label="Daily study time">
      {tracker.week.map(day => <li key={day.day} aria-label={`${dateLabel.format(new Date(day.day))}, ${duration(sumDay(day))}`}>
        <div className="study-week-column" data-today={day.day === tracker.today} aria-hidden="true">
          {studyActivities.map(activity => <i key={activity} data-activity={activity} style={{ height: `${(day.minutes[activity] / highest) * 100}%` }} />)}
        </div><span aria-hidden="true">{dayLabel.format(new Date(day.day))}</span>
      </li>)}
    </ul>
    <div className="study-week-legend">{studyActivities.map(activity => <span key={activity} data-activity={activity}>{activityLabels[activity]}</span>)}</div>
  </section>;
}

function StudyLogForm({ token, today, onCancel, onSaved }: { token: string; today: string; onCancel: () => void; onSaved: () => void }) {
  const [submissionId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await logStudySession(token, { submissionId, activity: String(fields.get("activity")) as StudyActivity,
        minutes: Number(fields.get("minutes")), note: String(fields.get("note")), day: String(fields.get("day")) });
      onSaved();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "The session could not be logged."); }
    finally { setBusy(false); }
  }
  return <form className="mobile-form study-group-form study-log-form" onSubmit={event => void save(event)}>
    <h2>Log a study session</h2>
    <fieldset disabled={busy}>
      <label><span>Activity</span><select name="activity">{studyActivities.map(activity => <option key={activity} value={activity}>{activityLabels[activity]}</option>)}</select></label>
      <label><span>Minutes</span><input name="minutes" type="number" min="1" max="720" required /></label>
      <label><span>Date</span><input name="day" type="date" max={today} defaultValue={today} required /></label>
      <label><span>Course or chapter (optional)</span><input name="note" maxLength={140} /></label>
    </fieldset>
    {error && <p role="alert" className="workflow-error">{error}</p>}
    <div className="study-group-actions"><button type="submit" className="primary-app-button" disabled={busy}>{busy ? "Saving…" : "Save session"}</button>
      <button type="button" className="secondary-app-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

export function StudyTrackerView({ token, accountId, onBack, showToast }: { token: string; accountId: string; onBack: () => void; showToast: (message: string) => void }) {
  const [tracker, setTracker] = useState<StudyTracker>();
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void getStudyTracker(token, controller.signal).then(result => {
      if (!controller.signal.aborted) { setTracker(result); setError(""); }
    }).catch(issue => { if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Your study tracker could not be loaded."); });
    return () => controller.abort();
  }, [attempt, token]);

  async function updateGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writing) return;
    const value = Number(new FormData(event.currentTarget).get("goal"));
    setWriting(true);
    setError("");
    try { await saveStudyGoal(token, value); refresh(value => value + 1); showToast("Daily reading goal saved."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "The goal could not be saved."); }
    finally { setWriting(false); }
  }

  async function removeSession(id: string) {
    if (writing) return;
    setWriting(true);
    setError("");
    try { await removeStudySession(token, id); setRemoving(undefined); refresh(value => value + 1); showToast("Study session removed."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "The session could not be removed."); }
    finally { setWriting(false); }
  }

  const latest = tracker?.week.at(-1);
  const readToday = latest?.minutes.reading ?? 0;
  const percent = tracker ? Math.min(100, Math.round(100 * readToday / tracker.goal)) : 0;
  return <main className="mobile-page study-tracker-page">
    <CompactHeader title="Study Tracker" onBack={onBack} />
    {error && <div className="workflow-note"><p role="alert">{error}</p><button type="button" className="secondary-app-button" onClick={() => refresh(value => value + 1)}>Refresh tracker</button></div>}
    {tracker && latest ? <>
      <div className="study-tracker-dashboard">
        <section className="study-reading-panel" aria-labelledby="reading-heading">
          <div className="study-tracker-heading"><h2 id="reading-heading">Reading today</h2><BookOpen size={20} aria-hidden="true" /></div>
          <div className="study-ring" role="progressbar" aria-label="Daily reading goal" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
            aria-valuetext={`${readToday} of ${tracker.goal} minutes`} style={{ "--study-progress": `${percent}%` } as CSSProperties}>
            <div><strong>{readToday} min</strong><small>{tracker.goal} min goal</small></div>
          </div>
          <div className="study-tracker-total"><Clock3 size={17} aria-hidden="true" /><span>Total study today</span><strong>{duration(sumDay(latest))}</strong></div>
        </section>
        <WeekActivity tracker={tracker} />
      </div>
      <div className="study-tracker-controls">
        <form key={tracker.goal} className="study-goal-form" onSubmit={event => void updateGoal(event)}>
          <label htmlFor="daily-study-goal"><Target size={17} aria-hidden="true" /> Daily reading goal</label>
          <div><input id="daily-study-goal" name="goal" type="number" min="5" max="480" defaultValue={tracker.goal} required /><span>min</span>
            <button type="submit" className="secondary-app-button" disabled={writing}>Save goal</button></div>
        </form>
        {!showLog && <button type="button" className="primary-app-button" onClick={() => setShowLog(true)}><Plus size={18} aria-hidden="true" /> Log session</button>}
      </div>
      {showLog && <StudyLogForm token={token} today={tracker.today} onCancel={() => setShowLog(false)} onSaved={() => {
        setShowLog(false); refresh(value => value + 1); showToast("Study session logged.");
      }} />}
      <FocusTimer key={accountId} token={token} accountId={accountId} onSaved={() => {
        refresh(value => value + 1); showToast("Focus session logged.");
      }} />
      <section className="study-tracker-panel study-history"><h2>Recent sessions</h2>
        {tracker.recent.length ? <ul>{tracker.recent.map(session => <li key={session.id}>
          <div><strong>{session.note || activityLabels[session.activity]}</strong><small>{activityLabels[session.activity]} · <time dateTime={session.day}>{dateLabel.format(new Date(session.day))}</time></small></div>
          <span>{duration(session.minutes)}</span>
          {removing === session.id ? <div className="study-group-confirm"><button type="button" className="student-danger-button" disabled={writing} onClick={() => void removeSession(session.id)}>Remove this session</button>
            <button type="button" className="secondary-app-button" disabled={writing} onClick={() => setRemoving(undefined)}>Keep session</button></div>
            : <button type="button" className="forum-text-button" onClick={() => setRemoving(session.id)}>Remove</button>}
        </li>)}</ul> : <p>Log a reading, revision, or assignment session to start your history.</p>}
      </section>
    </> : !error && <p className="workflow-note" role="status">Loading your study tracker…</p>}
  </main>;
}
