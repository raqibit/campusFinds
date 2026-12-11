import { useEffect, useState, type FormEvent } from "react";
import { Check, Search, UserRoundPlus, UsersRound, X } from "lucide-react";
import { Pagination } from "@/components/campusfind-ui";
import { ProfileAvatar } from "@/components/profile-view";
import { listCampusPeople, updateCampusFollow, type CampusPeopleQuery, type CampusPerson } from "@/lib/api";
import type { CampusMemberScope } from "@/server/src/config/profile-options";

export function CampusMemberFilter({ label, scope, onChange }: {
  label: string; scope: CampusMemberScope; onChange: (scope: CampusMemberScope) => void;
}) {
  return <div className="campus-member-filter" role="group" aria-label={label}>
    <button type="button" aria-pressed={scope === "campus"} onClick={() => onChange("campus")}>All campus</button>
    <button type="button" aria-pressed={scope === "following"} onClick={() => onChange("following")}>Following</button>
  </div>;
}

export function CampusFollowButton({ token, id, name, following, onChange }: {
  token: string; id: string; name: string; following: boolean; onChange: (following: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function changeFollow() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updateCampusFollow(token, id, !following);
      onChange(!following);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The follow could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="campus-follow-action">
    <button type="button" className="campus-follow-button" data-following={following} disabled={busy}
      aria-label={`${following ? "Unfollow" : "Follow"} ${name}`} title={following ? `Unfollow ${name}` : undefined}
      onClick={() => void changeFollow()}>
      {following ? <Check size={16} aria-hidden="true" /> : <UserRoundPlus size={16} aria-hidden="true" />}
      {busy ? "Updating…" : following ? "Following" : "Follow"}
    </button>
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </div>;
}

export function CampusPeopleView({ token, query, onQuery, onProfile }: {
  token: string; query: CampusPeopleQuery; onQuery: (query: CampusPeopleQuery) => void; onProfile: (id: string) => void;
}) {
  const [draft, setDraft] = useState(query.q);
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: CampusPerson[]; total: number; limit: number; error?: string }>();
  const key = JSON.stringify([query.q, query.scope, query.page]);
  const ready = result?.key === key ? result : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void listCampusPeople(token, query, controller.signal).then(({ data, meta }) => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(meta.total / meta.limit));
      if (query.page > lastPage) onQuery({ ...query, page: lastPage });
      else setResult({ key, rows: data, total: meta.total, limit: meta.limit });
    }).catch(issue => {
      if (!controller.signal.aborted) {
        setResult({ key, rows: [], total: 0, limit: 12, error: issue instanceof Error ? issue.message : "People could not be loaded." });
      }
    });
    return () => controller.abort();
  }, [attempt, key, onQuery, query, token]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = draft.trim();
    setDraft(q);
    onQuery({ ...query, q, page: 1 });
  }

  return <section className="campus-people" aria-labelledby="campus-people-title">
    <header className="campus-people-header">
      <div>
        <h1 id="campus-people-title">People</h1>
        <p>Find classmates who have shared a campus profile.</p>
      </div>
      <CampusMemberFilter label="People to show" scope={query.scope} onChange={scope => {
        if (scope !== query.scope) onQuery({ ...query, scope, page: 1 });
      }} />
    </header>
    <form className="campus-people-search" role="search" aria-label="Search campus people" onSubmit={search}>
      <label htmlFor="campus-people-query">Search by name, course, or career interest</label>
      <div className="campus-people-search-field">
        <Search size={18} aria-hidden="true" />
        <input id="campus-people-query" autoComplete="off" maxLength={100} type="search" placeholder="Try Computer Science" value={draft} onChange={event => setDraft(event.target.value)} />
      </div>
      <button type="submit" className="primary-app-button">Search</button>
      {query.q && <button type="button" className="campus-search-clear" onClick={() => {
        setDraft("");
        onQuery({ ...query, q: "", page: 1 });
      }}><X size={15} aria-hidden="true" /> Clear search</button>}
    </form>
    {!ready ? <p className="workflow-note" role="status">Finding campus members…</p>
      : ready.error ? <div className="forum-empty"><p role="alert">{ready.error}</p><button type="button" className="secondary-app-button" onClick={() => retry(value => value + 1)}>Try again</button></div>
        : ready.rows.length ? <>
          <p className="campus-people-count" role="status">{ready.total} {ready.total === 1 ? "member" : "members"}</p>
          <ul className="campus-people-list">{ready.rows.map(person => <li key={person.id} className="campus-person">
            <button type="button" className="campus-person-profile" aria-label={`View campus profile for ${person.fullName}`} onClick={() => onProfile(person.id)}>
              <ProfileAvatar name={person.fullName} style={person.avatar} photo={person.photo} />
              <span>
                <strong>{person.fullName}</strong>
                {person.course && <small>{person.course}</small>}
                {person.career && <small>{person.career}</small>}
              </span>
            </button>
            <CampusFollowButton token={token} id={person.id} name={person.fullName} following={person.isFollowing} onChange={() => retry(value => value + 1)} />
          </li>)}</ul>
        </> : <div className="forum-empty">
          <span className="forum-topic-icon studies"><UsersRound size={20} aria-hidden="true" /></span>
          <h2>{query.q ? "No matching profiles" : query.scope === "following" ? "You aren’t following anyone yet" : "No shared profiles yet"}</h2>
          {query.q ? <p>Try a different name, course, or career interest.</p> : query.scope === "following" && <button type="button" className="secondary-app-button" onClick={() => onQuery({ ...query, scope: "campus", page: 1 })}>Browse campus profiles</button>}
        </div>}
    {ready && !ready.error && <Pagination label="People pages" page={query.page} pageCount={Math.min(500, Math.ceil(ready.total / ready.limit))}
      onPage={page => onQuery({ ...query, page })} />}
  </section>;
}
