import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowRight, BellOff, BookOpen, Flag, MapPin, MessageCircle, PackageSearch, Send, Settings2, ShieldCheck, UsersRound } from "lucide-react";
import { CompactHeader } from "@/components/campusfind-ui";
import { ReportImage } from "@/components/report-ui";
import {
  ApiRequestError, apiConfigured, chatEvents, listCampusRooms, listChatMessages, markChatRead, reportRoomMessage,
  saveChatPreferences, sendChatMessage, setChatTyping,
  type ApiChatMeta, type ApiChatMessage, type ApiChatPosition, type ApiChatRoom, type ApiForumFlag, type ApiSession, type ChatAddress,
} from "@/lib/api";
import { campusTimeZone } from "@/lib/campus";
import { campusProfileLink } from "@/lib/campus-profile-link";
import { campusRooms, defaultChatPreferences, type ChatPreferences } from "@/server/src/config/chat";

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: campusTimeZone, hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { timeZone: campusTimeZone, dateStyle: "medium" });
const roomIcons = { study: BookOpen, "campus-life": UsersRound, "lost-found-tips": PackageSearch } as const;
const preferenceLabels: Record<keyof ChatPreferences, string> = {
  typing: "Show when I’m typing",
  readReceipts: "Share delivery and read receipts",
  shareProfile: "Link my campus profile",
  muted: "Mute conversation",
};
const reportReasons = {
  spam: "Spam", harassment: "Harassment", personal_information: "Personal information", unsafe: "Unsafe content", other: "Other",
} as const;

function comparePosition(left: ApiChatPosition, right: ApiChatPosition) {
  return left.createdAt.localeCompare(right.createdAt) || left._id.localeCompare(right._id);
}

function useTyping(token: string, { kind, id }: ChatAddress) {
  const marker = useRef({ last: 0, active: false, timeout: 0 });
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const publish = useCallback((active: boolean) => {
    pending.current = pending.current.then(() => setChatTyping(token, { kind, id }, active)).catch(() => undefined);
  }, [token, kind, id]);

  const stop = useCallback(() => {
    window.clearTimeout(marker.current.timeout);
    if (marker.current.active) publish(false);
    marker.current = { last: 0, active: false, timeout: 0 };
  }, [publish]);

  useEffect(() => {
    const visibilityChanged = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => { document.removeEventListener("visibilitychange", visibilityChanged); stop(); };
  }, [stop]);

  function update(active: boolean) {
    if (!active) { stop(); return; }
    const now = Date.now();
    if (!marker.current.active || now - marker.current.last >= 2300) {
      marker.current.active = true;
      marker.current.last = now;
      publish(true);
    }
    window.clearTimeout(marker.current.timeout);
    marker.current.timeout = window.setTimeout(stop, 3200);
  }
  return { update, stop };
}

function ChatSubject({ item, onPickup }: { item: NonNullable<ApiChatMeta["subject"]>; onPickup?: (id: string) => void }) {
  return <section className="chat-subject">
    <div className="chat-subject-picture"><ReportImage report={{
      id: item.id, title: item.title, image: item.images?.[0], images: item.images, category: item.category, type: item.type,
      description: "", location: "", date: "", reporter: "", accent: "", initials: "", status: "claimed",
    }} alt="" illustrate /></div>
    <div><h2>{item.title}</h2><p><MapPin size={14} aria-hidden="true" /> {item.point}</p></div>
    {onPickup && item.handoverId && <button type="button" className="secondary-app-button" onClick={() => onPickup(item.handoverId!)}>
      {item.deskPickup ? "View pickup" : "View handover"}<ArrowRight size={15} aria-hidden="true" />
    </button>}
  </section>;
}

function LiveChat({ session, address, room, onBack, onPickup, showToast, navigation }: {
  navigation?: ReactNode;
  session: ApiSession;
  address: ChatAddress;
  room?: Pick<ApiChatRoom, "title" | "description">;
  onBack: () => void;
  onPickup?: (id: string) => void;
  showToast: (message: string) => void;
}) {
  const { kind, id } = address;
  const token = session.token;
  const live = useRef<HTMLDivElement>(null);
  const refreshRef = useRef<() => void>(() => undefined);
  const deliveryRequest = useRef("");
  const readRequest = useRef("");
  const submission = useRef<{ body: string; id: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [before, setBefore] = useState<ApiChatPosition>();
  const page = before?._id || "latest";
  const [feed, setFeed] = useState<{ page: string; data: ApiChatMessage[]; meta: ApiChatMeta }>();
  const [nearBottom, setNearBottom] = useState(true);
  const [sendBusy, setSendBusy] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [loadIssue, setLoadIssue] = useState("");
  const [actionIssue, setActionIssue] = useState("");
  const [closed, setClosed] = useState(false);
  const [flagging, setFlagging] = useState<ApiChatMessage>();
  const [flagBusy, setFlagBusy] = useState(false);
  const [flagged, setFlagged] = useState<string[]>([]);
  const current = feed?.page === page ? feed : undefined;
  const messages = current?.data ?? [];
  const lastMessage = messages.at(-1)?._id;
  const lastOwn = messages.findLast(message => message.mine);
  const lastIncoming = messages.findLast(message => !message.mine);
  const readThrough = current?.meta.readThrough;
  const delivered = current?.meta.delivered;
  const seen = current?.meta.seen;
  const preferences = feed?.meta.preferences ?? defaultChatPreferences;
  const subject = feed?.meta.subject;
  const typingCount = loadIssue ? 0 : current?.meta.typingCount ?? 0;
  const typing = useTyping(token, { kind, id });

  useEffect(() => {
    const controller = new AbortController();
    const scope = { kind, id };
    let typingActive = false;
    let loading = false;
    let queued = false;
    let blocked = false;
    const stream = chatEvents(scope);
    async function refresh() {
      if (blocked || document.hidden || controller.signal.aborted) return;
      if (loading) { queued = true; return; }
      loading = true;
      try {
        do {
          queued = false;
          const result = await listChatMessages(token, scope, before, controller.signal);
          if (controller.signal.aborted) return;
          typingActive = result.meta.typingCount > 0;
          setFeed({ ...result, page });
          setLoadIssue("");
        } while (queued && !controller.signal.aborted);
      } catch (issue) {
        if (controller.signal.aborted) return;
        setLoadIssue(issue instanceof Error ? issue.message : "Messages could not be loaded.");
        if (issue instanceof ApiRequestError && [401, 403, 404, 409].includes(issue.status)) {
          stream.close();
          blocked = true;
          setClosed(true);
          setFeed(undefined);
        }
      } finally { loading = false; }
    }
    refreshRef.current = () => void refresh();
    stream.onmessage = refreshRef.current;
    stream.onerror = refreshRef.current;
    let ticks = 0;
    // A lost typing-stop event must not leave the indicator visible until the next poll.
    const fallback = window.setInterval(() => {
      if (!document.hidden && !loading && (typingActive || stream.readyState !== EventSource.OPEN || ++ticks % 6 === 0)) void refresh();
    }, 8000);
    window.addEventListener("online", refreshRef.current);
    document.addEventListener("visibilitychange", refreshRef.current);
    void refresh();
    const visibilityHandler = refreshRef.current;
    return () => {
      controller.abort();
      stream.close();
      window.clearInterval(fallback);
      window.removeEventListener("online", visibilityHandler);
      document.removeEventListener("visibilitychange", visibilityHandler);
    };
  }, [before, kind, id, page, token]);

  useEffect(() => {
    if (nearBottom && !before) live.current?.scrollTo({ top: live.current.scrollHeight, behavior: "instant" });
  }, [lastMessage, nearBottom, before]);

  useEffect(() => {
    if (kind !== "case" || !lastIncoming || closed || before || deliveryRequest.current === lastIncoming._id) return;
    if (readThrough && comparePosition(readThrough, lastIncoming) >= 0) return;
    if (nearBottom && !document.hidden && document.hasFocus()) return; // Read implies delivery.
    deliveryRequest.current = lastIncoming._id;
    void markChatRead(token, { kind, id }, lastIncoming._id, true).catch(() => {
      if (deliveryRequest.current === lastIncoming._id) deliveryRequest.current = "";
    });
  }, [before, closed, id, kind, lastIncoming, nearBottom, readThrough, token]);

  useEffect(() => {
    if (!lastIncoming || closed || before || !nearBottom) return;
    const message = lastIncoming;
    function mark() {
      if (document.hidden || !document.hasFocus() || readRequest.current === message._id) return;
      if (readThrough && comparePosition(readThrough, message) >= 0) return;
      readRequest.current = message._id;
      void markChatRead(token, { kind, id }, message._id).catch(() => {
        if (readRequest.current === message._id) readRequest.current = "";
      });
    }
    mark();
    window.addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => { window.removeEventListener("focus", mark); document.removeEventListener("visibilitychange", mark); };
  }, [before, closed, id, kind, lastIncoming, nearBottom, readThrough, token]);

  function latest() {
    setBefore(undefined);
    setNearBottom(true);
    live.current?.scrollTo({ top: live.current.scrollHeight, behavior: "instant" });
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || closed || sendBusy) return;
    if (submission.current?.body !== body) submission.current = { body, id: crypto.randomUUID() };
    setSendBusy(true);
    setActionIssue("");
    typing.stop();
    try {
      await sendChatMessage(token, address, { body, clientMessageId: submission.current.id });
      submission.current = null;
      setDraft("");
      latest();
      refreshRef.current();
    } catch (issue) {
      setActionIssue(issue instanceof Error ? issue.message : "Your message could not be sent.");
    } finally { setSendBusy(false); }
  }

  async function changePreference(preference: keyof ChatPreferences, value: boolean) {
    setSettingsBusy(true);
    setActionIssue("");
    if (preference === "typing" && !value) typing.stop();
    try {
      const result = await saveChatPreferences(token, address, { [preference]: value });
      setFeed(currentFeed => currentFeed && { ...currentFeed, meta: { ...currentFeed.meta, preferences: result.data } });
      refreshRef.current();
    } catch (issue) {
      setActionIssue(issue instanceof Error ? issue.message : "Chat settings could not be saved.");
    } finally { setSettingsBusy(false); }
  }

  async function report(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!flagging || flagBusy) return;
    const reason = new FormData(event.currentTarget).get("reason") as ApiForumFlag["reason"];
    setFlagBusy(true);
    setActionIssue("");
    try {
      await reportRoomMessage(token, id, flagging._id, reason);
      setFlagged(items => [...items, flagging._id]);
      setFlagging(undefined);
      showToast("Message sent to community moderators for review.");
    } catch (issue) {
      setActionIssue(issue instanceof Error ? issue.message : "This report could not be sent.");
    } finally { setFlagBusy(false); }
  }

  return <main className={navigation ? "mobile-page live-chat-page public-room" : "mobile-page live-chat-page"}>
    {navigation || <CompactHeader title={room?.title || "Recovery chat"} onBack={onBack} />}
    {subject && <ChatSubject item={subject} onPickup={onPickup} />}
    <div className="live-chat-toolbar">
      <p>{room ? <><UsersRound size={16} aria-hidden="true" /> {navigation ? "Campus Life · All members" : "Campus members"}</> : <><ShieldCheck size={16} aria-hidden="true" /> Private conversation</>}
        {preferences.muted && <BellOff size={15} aria-label="Muted" />}</p>
      {!closed && <details className="chat-settings">
        <summary><Settings2 size={16} aria-hidden="true" /> Chat settings</summary>
        <fieldset disabled={settingsBusy || !current} aria-label="Chat settings">
          {(Object.keys(preferenceLabels) as (keyof ChatPreferences)[]).filter(option => kind === "case" || option !== "readReceipts").map(option =>
            <label key={option}><input type="checkbox" checked={preferences[option]} onChange={event => void changePreference(option, event.target.checked)} /> {preferenceLabels[option]}</label>)}
          <small>Profile links follow your campus visibility setting.</small>
        </fieldset>
      </details>}
    </div>
    <section className="live-chat-panel" aria-label={room ? room.title + " messages" : "Private messages"}>
      {(before || current?.meta.hasMore) && <nav className="chat-history-controls" aria-label="Message history">
        {current?.meta.hasMore && messages[0] && <button type="button" className="secondary-app-button" onClick={() => {
          setBefore(messages[0]); setNearBottom(false); live.current?.scrollTo({ top: 0, behavior: "instant" });
        }}>Earlier messages</button>}
        {before && <button type="button" className="secondary-app-button" onClick={latest}>Back to latest</button>}
      </nav>}
      <div ref={live} className="live-chat-messages" role="log" aria-label="Messages" tabIndex={0}
        onScroll={event => { const list = event.currentTarget; setNearBottom(list.scrollHeight - list.scrollTop - list.clientHeight < 60); }}>
        {!current && !loadIssue && <p className="workflow-note" role="status">Loading messages…</p>}
        {current && !messages.length && <div className="chat-empty"><MessageCircle size={23} aria-hidden="true" />
          <p>{room ? room.description : subject?.handoverId ? "Arrange collection at the agreed handover point." : "Compare details here. Keep verification clues, pickup codes and contact details private. Wait for approval before handing over the item."}</p></div>}
        {messages.map((message, index) => {
          const time = new Date(message.createdAt);
          const previous = messages[index - 1];
          const newDay = !previous || day.format(new Date(previous.createdAt)) !== day.format(time);
          const newSender = newDay || previous.mine !== message.mine || previous.sender.label !== message.sender.label;
          return <div className="live-chat-entry" key={message._id}>
            {newDay && <p className="chat-day"><time dateTime={message.createdAt}>{day.format(time)}</time></p>}
            <article className={message.mine ? "chat-bubble mine" : "chat-bubble"}>
              {!message.mine && newSender && <small>{message.sender.profileId
                ? <a className="chat-member-link" href={campusProfileLink(message.sender.profileId)} target="_blank" rel="noreferrer">{message.sender.label}</a>
                : message.sender.label}</small>}
              <p>{message.body}</p>
              <div className="chat-bubble-meta">
                <time dateTime={message.createdAt}>{clock.format(time)}</time>
                {kind === "case" && message._id === lastOwn?._id && <span aria-live="polite">
                  {seen && comparePosition(seen, message) >= 0 ? "Seen" :
                    delivered && comparePosition(delivered, message) >= 0 ? "Delivered" : "Sent"}
                </span>}
                {kind === "room" && !message.mine && <button type="button" aria-label="Report message" disabled={flagged.includes(message._id)}
                  onClick={() => { setActionIssue(""); setFlagging(message); }}><Flag size={14} aria-hidden="true" /></button>}
              </div>
            </article>
          </div>;
        })}
      </div>
      {!before && !nearBottom && <button type="button" className="secondary-app-button chat-jump" onClick={latest}><ArrowDown size={15} aria-hidden="true" /> Jump to latest</button>}
      {loadIssue && <p className="workflow-error" role="alert">{loadIssue}</p>}
      {actionIssue && <p className="workflow-error" role="alert">{actionIssue}</p>}
      {flagging && <form className="mobile-form chat-flag-form" onSubmit={event => void report(event)}>
        <p><strong>Report this message</strong></p>
        <label><span>Reason</span><select name="reason" required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(reportReasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <div className="chat-quick-replies">
          <button type="submit" className="primary-app-button" disabled={flagBusy}>Send report</button>
          <button type="button" className="secondary-app-button" disabled={flagBusy} onClick={() => setFlagging(undefined)}>Cancel</button>
        </div>
      </form>}
      {!closed && !flagging && <div className="live-chat-input">
        <p className="chat-typing" role="status">{typingCount > 0 && (room ? (typingCount === 1 ? "Someone is typing…" : `${typingCount} people are typing…`) : `${subject?.peerRole || "Someone"} is typing…`)}</p>
        {subject && <div className="chat-quick-replies" aria-label="Quick replies">
          {(!subject.handoverId ? [["I can describe it", "I can share more identifying details."], ["Compare details", "Can we compare the item details privately?"]] : subject.deskPickup ? [["At the desk", "I’m at the desk."], ["Opening hours?", "When is the desk open?"]]
            : [["At meeting point", "I’m at the meeting point."], ["Reschedule", "Can we reschedule?"]]).map(([label, reply]) =>
            <button key={label} type="button" className="secondary-app-button" disabled={sendBusy} onClick={() => setDraft(reply)}>{label}</button>)}
        </div>}
        <form className="chat-compose" onSubmit={event => void send(event)}>
          <label className="sr-only" htmlFor="live-chat-draft">Write a message</label>
          <textarea id="live-chat-draft" rows={navigation ? 1 : 2} maxLength={2000} value={draft} onBlur={typing.stop}
            onChange={event => { setDraft(event.target.value); typing.update(preferences.typing && Boolean(event.target.value.trim())); }}
            placeholder={navigation ? "Message Campus Life…" : "Write a message…"} required disabled={sendBusy} />
          <button type="submit" className="primary-app-button" aria-label="Send message" disabled={sendBusy || !draft.trim()}>
            {sendBusy ? "Sending…" : <Send size={18} aria-hidden="true" />}
          </button>
        </form>
      </div>}
    </section>
  </main>;
}

export function ChatView({ session, matchId, onBack, onPickup, showToast }: {
  session: ApiSession | null; matchId: string | null; onBack: () => void; onPickup: (id: string) => void; showToast: (message: string) => void;
}) {
  if (!session || !apiConfigured || session.token === "campusfind-demo-session" || !matchId) {
    return <main className="mobile-page"><CompactHeader title="Recovery chat" onBack={onBack} />
      <p className="workflow-note">Open a match alert or active claim to chat privately.</p></main>;
  }
  return <LiveChat key={matchId} session={session} address={{ kind: "case", id: matchId }} onBack={onBack} onPickup={onPickup} showToast={showToast} />;
}

export function CampusLifeChat(props: Pick<Parameters<typeof LiveChat>[0], "session" | "onBack" | "showToast" | "navigation">) {
  const room = campusRooms.find(entry => entry.id === "campus-life")!;
  return <LiveChat {...props} address={{ kind: "room", id: room.id }} room={room} />;
}

export function CampusRoomsView({ session, onBack, showToast }: { session: ApiSession; onBack: () => void; showToast: (message: string) => void }) {
  const [selected, setSelected] = useState<ApiChatRoom>();
  const [rooms, setRooms] = useState<ApiChatRoom[]>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (selected) return;
    const controller = new AbortController();
    void listCampusRooms(session.token, controller.signal).then(result => setRooms(result.data))
      .catch(issue => { if (!controller.signal.aborted) setError((issue as Error).message); });
    return () => controller.abort();
  }, [selected, session.token, refresh]);

  if (selected) return <LiveChat key={selected.id} session={session} address={{ kind: "room", id: selected.id }}
    room={selected} onBack={() => { setSelected(undefined); setRooms(undefined); setError(""); }} showToast={showToast} />;

  return <main className="mobile-page chat-rooms-page">
    <CompactHeader title="Campus rooms" onBack={onBack} />
    {error ? <div className="workflow-note"><p role="alert">{error}</p><button className="secondary-app-button" type="button"
      onClick={() => { setError(""); setRefresh(value => value + 1); }}>Retry</button></div>
      : !rooms && <p className="workflow-note" role="status">Loading campus rooms…</p>}
    <div className="chat-rooms-grid">
      {rooms?.map(room => {
        const Icon = roomIcons[room.id];
        return <button key={room.id} type="button" className="chat-room-card" data-room={room.id} onClick={() => setSelected(room)}>
          <span className="chat-room-icon"><Icon size={23} aria-hidden="true" /></span>
          <span className="chat-room-description"><strong>{room.title}</strong><span>{room.description}</span></span>
          {room.muted ? <BellOff size={17} aria-label="Muted" /> : room.unread > 0
            ? <span className="chat-room-count" aria-label={room.unread > 99 ? "More than 99 unread" : `${room.unread} unread`}>{room.unread > 99 ? "99+" : room.unread}</span>
            : <ArrowRight size={17} aria-hidden="true" />}
        </button>;
      })}
    </div>
  </main>;
}
