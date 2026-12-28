import { useEffect, useState } from "react";
import { ArrowRight, BellOff, BookOpen, Megaphone, PackageSearch, UsersRound } from "lucide-react";
import { request, listCampusRooms, type ApiChatRoom, type ApiSession } from "@/lib/api";
import { directEnabled } from "@/lib/direct";
import { LiveChat } from "./chat-view";
import { DirectList } from "./direct-view";
import styles from "./community.module.css";

const icons = {
  study: BookOpen,
  "campus-life": UsersRound,
  "lost-found-tips": PackageSearch,
  announcements: Megaphone,
};
type Props = {
  session: ApiSession;
  onDiscussions: () => void;
  onCase: (id: string) => void;
  showToast: (message: string) => void;
};

function Requests({ token }: { token: string }) {
  const [allowed, setAllowed] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void request<{ data: { allowRequests: boolean } }>(
      "/cases/direct/settings",
      { signal: controller.signal },
      token,
    )
      .then((result) => setAllowed(result.data.allowRequests))
      .catch(() => {
        if (!controller.signal.aborted) setError("Request preferences unavailable.");
      });
    return () => controller.abort();
  }, [token]);
  async function change() {
    setBusy(true);
    setError("");
    try {
      await request(
        "/cases/direct/settings",
        { method: "PATCH", body: JSON.stringify({ allowRequests: !allowed }) },
        token,
      );
      setAllowed(!allowed);
    } catch {
      setError("Could not update your preference. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label>
        <input type="checkbox" checked={!!allowed} onChange={change} disabled={busy || allowed === undefined} />{" "}
        Allow chat requests
      </label>
      <small>Doesn’t affect private claims or your profile visibility.</small>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function CommunityInbox({ session, onDiscussions, onCase, showToast }: Props) {
  const [tab, setTab] = useState("Groups");
  const [query, setQuery] = useState("");
  const [unread, setUnread] = useState(false);
  const [rooms, setRooms] = useState<ApiChatRoom[]>();
  const [selected, setSelected] = useState<ApiChatRoom>();
  const [issue, setIssue] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // Unsent text lives only until this signed-in inbox unmounts.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (tab === "Private") return;
    const controller = new AbortController();
    const load = () => {
      if (document.hidden) return;
      void listCampusRooms(session.token, controller.signal)
        .then((r) => {
          if (!controller.signal.aborted) {
            setRooms(r.data);
            setIssue(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setIssue(true);
        });
    };
    load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [session.token, tab, refresh, selected]);
  const visible = rooms?.filter(
    (room) =>
      (room.id === "announcements") === (tab === "Channels") &&
      (!unread || room.unread > 0) &&
      [room.title, room.last].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
  );
  const tabs = directEnabled ? ["Groups", "Private", "Channels"] : ["Groups", "Channels"];
  return (
    <div className={styles.layout} data-open={!!selected}>
      <section className={"mobile-page " + styles.inbox} aria-label="Community">
        <h1>Community</h1>
        <nav aria-label="Conversations">
          {tabs.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={tab === name}
              onClick={() => {
                setTab(name);
                setSelected(undefined);
                setQuery("");
              }}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className={styles.filters}>
          <input
            type="search"
            aria-label="Search conversations"
            placeholder="Search conversations"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" aria-pressed={unread} onClick={() => setUnread(!unread)}>
            Unread
          </button>
        </div>
        {tab === "Private" ? (
          <>
            <DirectList session={session} onOpen={onCase} query={query} unread={unread} />
            <Requests token={session.token} />
          </>
        ) : issue ? (
          <button type="button" onClick={() => setRefresh((n) => n + 1)}>
            Retry loading conversations
          </button>
        ) : !visible ? (
          <p role="status">Loading conversations…</p>
        ) : !visible.length ? (
          <p>No matching conversations.</p>
        ) : (
          visible.map((room) => {
            const Icon = icons[room.id];
            return (
              <button key={room.id} className={styles.room} type="button" onClick={() => setSelected(room)}>
                <span className="chat-room-icon">
                  <Icon size={22} aria-hidden />
                </span>
                <span>
                  <strong>{room.title}</strong>
                  <small>{room.last || room.description}</small>
                </span>
                <span>
                  {room.time && (
                    <small>
                      {new Date(room.time).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </small>
                  )}
                  {room.muted ? (
                    <BellOff size={16} aria-label="Muted" />
                  ) : room.unread > 0 ? (
                    <b aria-label={room.unread + " unread"}>{room.unread}</b>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
        <button type="button" className="secondary-app-button" onClick={onDiscussions}>
          Discussions <ArrowRight aria-hidden size={17} />
        </button>
        <small>People, statuses and study groups are in Discussions.</small>
      </section>
      {selected && (
        <LiveChat
          key={selected.id}
          session={session}
          address={{ kind: "room", id: selected.id }}
          room={selected}
          initialDraft={drafts[selected.id]}
          onDraft={(value) => setDrafts((previous) => ({ ...previous, [selected.id]: value }))}
          onBack={() => setSelected(undefined)}
          showToast={showToast}
        />
      )}
    </div>
  );
}
