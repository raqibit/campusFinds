import { Bookmark } from "lucide-react";
import { useEffect, useState } from "react";
import { CompactHeader } from "@/components/campusfind-ui";
import { categories } from "@/components/report-ui";
import { listReportWatches, removeReportWatch, saveReportWatch, type ApiReportWatch, type ApiSession, type ReportWatchInput } from "@/lib/api";
import { campusShortName } from "@/lib/campus";
import { campusLandmarks } from "@/server/src/config/campus-landmarks";

const blankSearch: ReportWatchInput = { q: "", landmark: "", type: "all" };

export function SavedSearchesView({ session, initialDraft, onOpen, onBack, showToast }: {
  session: ApiSession;
  initialDraft?: ReportWatchInput;
  onOpen: (watch: ReportWatchInput) => void;
  onBack: () => void;
  showToast: (message: string) => void;
}) {
  const [draft, setDraft] = useState(initialDraft ?? blankSearch);
  const [searches, setSearches] = useState<ApiReportWatch[]>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void listReportWatches(session.token, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setSearches(data);
    }).catch(issue => {
      if (!controller.signal.aborted) setLoadError((issue as Error).message);
    });
    return () => controller.abort();
  }, [session.token, attempt]);

  async function save() {
    setBusy(true);
    setActionError("");
    try {
      const { data: watch } = await saveReportWatch(session.token, draft);
      setSearches(current => [watch, ...(current ?? []).filter(row => row.id !== watch.id)]);
      setDraft(blankSearch);
      showToast("Search saved");
    } catch (issue) {
      setActionError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setActionError("");
    try {
      await removeReportWatch(session.token, id);
      setSearches(current => current?.filter(watch => watch.id !== id));
      showToast("Saved search removed");
    } catch (issue) {
      setActionError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mobile-page watch-page">
      <CompactHeader title="Saved searches" onBack={onBack} />
      <section className="watch-panel" aria-labelledby="watch-title">
        <h2 id="watch-title">Watch for new reports</h2>
        <p>Choose an item, category or campus landmark. Matching reports appear first in your unread Alerts.</p>
        <form className="mobile-form" onSubmit={event => { event.preventDefault(); void save(); }}>
          <label>Keywords<input value={draft.q} onChange={event => setDraft({ ...draft, q: event.target.value })} maxLength={100} placeholder="e.g. black earbuds" /></label>
          <label>Landmark<input list="watch-landmarks" value={draft.landmark} onChange={event => setDraft({ ...draft, landmark: event.target.value })} maxLength={150} placeholder="e.g. Kenneth Dike Library" /></label>
          <datalist id="watch-landmarks">{campusShortName === "UI" && campusLandmarks.map(place => <option key={place.id} value={place.name} />)}</datalist>
          <label><span id="watch-category-label">Category</span><select aria-labelledby="watch-category-label" value={draft.category ?? ""} onChange={event => setDraft({ ...draft, category: (event.target.value || undefined) as ReportWatchInput["category"] })}>
            <option value="">Any category</option>
            {categories.filter(category => category.label !== "All").map(category => <option key={category.label}>{category.label}</option>)}
          </select></label>
          <label><span id="watch-type-label">Report type</span><select aria-labelledby="watch-type-label" value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as ReportWatchInput["type"] })}>
            <option value="all">Lost and found</option><option value="lost">Lost</option><option value="found">Found</option>
          </select></label>
          <button className="primary-app-button" disabled={!searches || busy || !(draft.q.trim() || draft.landmark.trim() || draft.category)}>Save search</button>
        </form>
      </section>
      {loadError && <div className="workflow-note"><p role="alert">{loadError}</p><button type="button" className="secondary-app-button" onClick={() => { setLoadError(""); setAttempt(value => value + 1); }}>Retry</button></div>}
      {actionError && <p className="workflow-note" role="alert">{actionError}</p>}
      {!searches && !loadError && <p className="workflow-note" role="status">Loading saved searches…</p>}
      {searches?.length === 0 && <p className="workflow-note">You haven’t saved a search yet.</p>}
      <ul className="watch-list">
        {searches?.map(watch => {
          const name = [watch.q, watch.category, watch.landmark].filter(Boolean).join(" · ");
          return <li className="watch-panel" key={watch.id}>
            <h3><Bookmark size={17} aria-hidden="true" /> {name}</h3>
            <p>{watch.type === "all" ? "Lost and found reports" : watch.type === "lost" ? "Lost reports" : "Found reports"}</p>
            <div className="watch-actions">
              <button type="button" className="secondary-app-button" onClick={() => onOpen(watch)}>Open search</button>
              <button type="button" className="secondary-app-button" disabled={busy} aria-label={`Remove ${name} saved search`} onClick={() => void remove(watch.id)}>Remove</button>
            </div>
          </li>;
        })}
      </ul>
    </main>
  );
}
