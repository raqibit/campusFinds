import { Bell, ChevronRight, MessageCircle, PackageCheck, Search, Settings, ShieldCheck, Sparkles } from "lucide-react";
import { CompactHeader, Pagination, SimpleTitle } from "@/components/campusfind-ui";
import type { useNotifications } from "@/components/use-notifications";
import type { ApiSession } from "@/lib/api";
import type { NotificationItem } from "@/lib/types";

const alertIcons = {
  lost: Search,
  found: PackageCheck,
  match: Sparkles,
  claim: ShieldCheck,
  handover: PackageCheck,
  chat: MessageCircle,
  forum: MessageCircle,
  system: Bell,
};

export function AlertsView({
  feed,
  session,
  showToast,
  onBack,
  onSettings,
  onSavedSearches,
  onFound,
  onMatch,
  onClaim,
  onHandover,
  onChat,
  onForum,
  onDirect,
  onSignIn,
}: {
  feed: ReturnType<typeof useNotifications>;
  session: ApiSession | null;
  showToast: (message: string) => void;
  onBack?: () => void;
  onSettings: () => void;
  onSavedSearches: () => void;
  onFound: (actionPath?: string) => void;
  onMatch: (actionPath?: string) => void;
  onClaim: (actionPath?: string) => void;
  onHandover: (actionPath?: string) => void;
  onChat: (actionPath?: string) => void;
  onDirect:(id:string,chat:boolean)=>void;
  onForum: (actionPath?: string) => void;
  onSignIn: () => void;
}) {
  const settingsButton = session ? (
    <button type="button" className="round-icon" aria-label="Alert settings" onClick={onSettings}>
      <Settings size={18} aria-hidden="true" />
    </button>
  ) : undefined;

  if (!session) {
    return (
      <main className="mobile-page alerts-page">
        {onBack ? <CompactHeader title="Alerts" onBack={onBack} /> : <SimpleTitle title="Alerts" />}
        <div className="guest-state">
          <span><Bell size={26} /></span>
          <h1>Sign in for alerts</h1>
          <p>Sign in to receive possible-match, claim-review and handover alerts.</p>
          <button type="button" className="primary-app-button" onClick={onSignIn}>Sign in for alerts</button>
        </div>
      </main>
    );
  }

  async function openNotification(item: NotificationItem) {
    try {
      await feed.markRead(item);
    } catch {
      showToast("This alert could not be marked as read. Please try again.");
    }
    const direct = item.actionPath?.match(/^\/cases\/direct\/([a-f\d]{24})$/);
    if (direct) { onDirect(direct[1],item.kind==="chat"); return; }
    if (item.kind === "found" || item.kind === "lost") onFound(item.actionPath);
    if (item.kind === "match") onMatch(item.actionPath);
    if (item.kind === "claim") onClaim(item.actionPath);
    if (item.kind === "handover") onHandover(item.actionPath);
    if (item.kind === "chat") onChat(item.actionPath);
    if (item.kind === "forum") onForum(item.actionPath);
  }

  async function markAllRead() {
    try {
      await feed.markAllRead();
    } catch {
      showToast("Alerts could not be marked as read. Please try again.");
    }
  }

  return (
    <main className="mobile-page alerts-page">
      {onBack ? <CompactHeader title="Alerts" onBack={onBack} action={settingsButton} /> : <SimpleTitle title="Alerts" />}
      <div className="alert-settings-link">
        <button type="button" className="secondary-app-button" onClick={onSavedSearches}>Saved searches</button>
        <button type="button" className="secondary-app-button" onClick={onSettings}>Alert settings</button>
      </div>
      <div className="segmented-tools" aria-label="Filter alerts">{(["claim", "chat", "match", "forum", "all", "watched", "lost", "found", "handover", "system"] as const).map((kind, index) =>
        <button type="button" key={kind} aria-pressed={feed.kind === kind} onClick={() => feed.changeKind(kind)}>{["Needs action", "Messages", "Matches", "Community", "All", "Watched", "Lost on campus", "Found on campus", "Collection", "System"][index]}</button>)}</div>
      {feed.error && (
        <div className="workflow-note">
          <p role="alert">{feed.error}</p>
          <button type="button" className="secondary-app-button" onClick={feed.reload}>Retry</button>
        </div>
      )}
      {feed.loading && <p className="workflow-note" role="status">Loading alerts…</p>}
      {Boolean(feed.items.length || feed.unread) && (
        <div className="today-label">
          Your updates
          <button type="button" disabled={!feed.unread} onClick={() => void markAllRead()}>
            Mark all read
          </button>
        </div>
      )}
      {feed.items.length > 0 ? (
        <div className="alert-list">
          {feed.items.map((item) => {
            const Icon = alertIcons[item.kind];
            return (
              <button
                type="button"
                key={item.id}
                className={item.read ? "alert-card" : "alert-card unread"}
                onClick={() => void openNotification(item)}
              >
                <span className={`alert-icon ${item.kind}`}>
                  <Icon size={item.kind === "chat" || item.kind === "forum" || item.kind === "system" ? 17 : 19} />
                </span>
                <span>
                  <strong>{item.title}</strong>
                  {item.watched && <span className="watch-label">Saved search match</span>}
                  <p>{item.message}</p>
                  <small>{item.time}</small>
                </span>
                {item.kind !== "system" && <ChevronRight size={17} />}
              </button>
            );
          })}
        </div>
      ) : !feed.loading && !feed.error && (
        <div className="empty-workflow">
          <span><Bell size={24} /></span>
          <h1>No new alerts</h1>
          <p>{feed.kind === "watched" ? "New reports matching your saved searches appear here." : "Possible matches, claim decisions and handover updates appear here."}</p>
        </div>
      )}
      <Pagination label="Alert pages" page={feed.page} pageCount={feed.pageCount} onPage={feed.setPage} />
    </main>
  );
}
