import { useEffect, useRef, useState } from "react";
import { apiConfigured, listNotifications, markAllNotificationsRead, markNotificationRead, type ApiNotification, type ApiPageMeta, type ApiSession } from "@/lib/api";
import { demoEnabled } from "@/lib/client-config";
import { enableAlertAudio, getAlertSound, playAlertChime } from "@/lib/alert-sounds";
import { seedNotifications } from "@/lib/demo-data";
import type { NotificationItem } from "@/lib/types";

type AlertFilter = "all" | "tasks" | "watched" | NotificationItem["kind"];
type NotificationFeed = {
  kind: AlertFilter;
  accountId: string;
  items: NotificationItem[];
  meta: ApiPageMeta & { unread: number };
};

function mapApiNotification(item: ApiNotification): NotificationItem {
  return {
    id: item._id,
    title: item.title,
    message: item.message,
    time: new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt)),
    kind: item.kind,
    read: Boolean(item.readAt),
    watched: item.watched,
    actionPath: item.actionPath,
  };
}

export function useNotifications(session: ApiSession | null, connectionRevision: number) {
  const [localItems, setLocalItems] = useState(demoEnabled ? seedNotifications : []);
  const [feed, setFeed] = useState<NotificationFeed | null>(null);
  const [kind, setKind] = useState<AlertFilter>("all");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState<{ accountId: string; page: number; kind: AlertFilter; message: string } | null>(null);
  const lastChime = useRef<{ accountId: string; personal: string; reports: string }>(null);
  const remoteSession = apiConfigured && session?.token !== "campusfind-demo-session" ? session : null;
  const currentFeed = remoteSession && feed?.accountId === remoteSession.user.id ? feed : null;
  const pageFeed = currentFeed?.meta.page === page && currentFeed.kind === kind ? currentFeed : null;
  const error = remoteSession && failure?.accountId === remoteSession.user.id && failure.page === page && failure.kind === kind ? failure.message : "";
  const accountId = remoteSession?.user.id;
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (!accountId) return;
    function unlock() {
      if (accountId && getAlertSound(accountId) !== "off") void enableAlertAudio();
    }
    window.addEventListener("pointerup", unlock);
    window.addEventListener("keydown", unlock);
    return () => { window.removeEventListener("pointerup", unlock); window.removeEventListener("keydown", unlock); };
  }, [accountId]);

  useEffect(() => {
    if (!remoteSession) return;
    const { token, user } = remoteSession;
    const controller = new AbortController();
    let active = true;
    let refreshing = false;

    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const result = await listNotifications(token, page, kind, controller.signal);
        if (active) {
          const next = result.meta.chime;
          const previous = lastChime.current;
          if (next && previous?.accountId === user.id) {
            const preference = getAlertSound(user.id);
            if (preference !== "off" && document.hasFocus() && !document.hidden &&
                (next.personal > previous.personal || (preference === "recovery-and-reports" && next.reports > previous.reports))) playAlertChime();
            lastChime.current = { accountId: user.id, personal: next.personal > previous.personal ? next.personal : previous.personal,
              reports: next.reports > previous.reports ? next.reports : previous.reports };
          } else if (next) lastChime.current = { accountId: user.id, ...next };
          setFeed({ kind, accountId: user.id, items: result.data.map(mapApiNotification), meta: result.meta });
          setFailure(null);
        }
      } catch (issue) {
        if (active) setFailure({
          accountId: user.id,
          page, kind,
          message: issue instanceof Error ? issue.message : "Alerts could not be loaded.",
        });
      } finally {
        refreshing = false;
      }
    }

    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15_000);
    const reconcile=()=>{if(!document.hidden)void refresh();};
    // Broadcast only invalidation. Every tab must reload its own permitted rows.
    const alerts = typeof BroadcastChannel === "function" ? new BroadcastChannel("campusfind-alerts") : null;
    channel.current = alerts;
    if (alerts) alerts.onmessage = reconcile;
    window.addEventListener("online",reconcile);
    window.addEventListener("focus",reconcile);
    document.addEventListener("visibilitychange",reconcile);
    return () => { active = false; window.clearInterval(timer);
      controller.abort();
      alerts?.close();
      channel.current = null;
      window.removeEventListener("online",reconcile);
      window.removeEventListener("focus",reconcile);
      document.removeEventListener("visibilitychange",reconcile);
    };
  }, [remoteSession, page, revision, kind, connectionRevision]);

  function reload() {
    setRevision((current) => current + 1);
  }

  async function markRead(item: NotificationItem) {
    if (item.read) return;
    if (remoteSession) {
      await markNotificationRead(remoteSession.token, item.id);
      channel.current?.postMessage("read");
      reload();
    } else {
      setLocalItems((items) => items.map((notice) => notice.id === item.id ? { ...notice, read: true } : notice));
    }
  }

  async function markAllRead() {
    if (remoteSession) {
      await markAllNotificationsRead(remoteSession.token);
      channel.current?.postMessage("read");
      reload();
    } else {
      setLocalItems((items) => items.map((item) => ({ ...item, read: true })));
    }
  }

  function addLocal(item: NotificationItem) {
    if (!remoteSession) setLocalItems((items) => [item, ...items]);
  }

  function reset() {
    setKind("all");
    setLocalItems(demoEnabled ? seedNotifications : []);
    setFeed(null);
    setFailure(null);
    lastChime.current = null;
    setPage(1);
  }

  return {
    items: remoteSession ? pageFeed?.items ?? [] : localItems.filter(item => kind === "all" || (kind === "watched" ? item.watched : kind==="tasks"? item.kind==="claim":item.kind === kind)),
    kind,
    changeKind: (next: AlertFilter) => { setPage(1); setKind(next); },
    unread: remoteSession ? currentFeed?.meta.unread ?? 0 : localItems.filter((item) => !item.read).length,
    page,
    pageCount: currentFeed ? Math.min(500, Math.ceil(currentFeed.meta.total / currentFeed.meta.limit)) : 0,
    loading: Boolean(remoteSession && !pageFeed && !error),
    error,
    setPage,
    reload,
    markRead,
    markAllRead,
    addLocal,
    reset,
  };
}
