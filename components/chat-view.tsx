import styles from "./community.module.css";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowRight, BellOff,  Flag, MapPin, MessageCircle, Send, Settings2, ShieldCheck, UsersRound } from "lucide-react";
import { CompactHeader } from "@/components/campusfind-ui";
import { ReportImage } from "@/components/report-ui";
import {
  ApiRequestError, apiConfigured, chatEvents, changeRoomMessage, listChatMessages, markChatRead, reportRoomMessage,
  saveChatPreferences, sendChatMessage, setChatTyping,
  type ApiChatMeta, type ApiChatMessage, type ApiChatPosition, type ApiChatRoom, type ApiForumFlag, type ApiSession, type ChatAddress,
} from "@/lib/api";
import { campusTimeZone } from "@/lib/campus";
import { campusProfileLink } from "@/lib/campus-profile-link";
import { defaultChatPreferences, type ChatPreferences } from "@/server/src/config/chat";

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: campusTimeZone, hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { timeZone: campusTimeZone, dateStyle: "medium" });
const preferenceLabels: Record<keyof ChatPreferences, string> = {
  typing: "Show when I’m typing",
  readReceipts: "Share read receipts",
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
    {onPickup && <button type="button" className="secondary-app-button" onClick={() => onPickup(item.handoverId)}>
      {item.deskPickup ? "View pickup" : "View handover"}<ArrowRight size={15} aria-hidden="true" />
    </button>}
  </section>;
}

export function LiveChat({ session, address, room, onBack, onPickup, showToast, onProof, caseTitle }: {
  caseTitle?:string; onProof?:(draft:string)=>void;
  session: ApiSession;
  address: ChatAddress;
  room?: ApiChatRoom;
  onBack: () => void;
  onPickup?: (id: string) => void;
  showToast: (message: string) => void;
}) {
  const { kind, id } = address;
  const token = session.token;
  const live = useRef<HTMLDivElement>(null);
  const refreshRef = useRef<() => void>(() => undefined);
  const readRequest = useRef("");
  const submission = useRef<{ body: string; id: string } | null>(null);
  const readOnly=room?.id==="announcements" && session.user.role!=="admin";
  const [reply,setReply]=useState<string>();
  const [search,setSearch]=useState("");
  const [saved,setSaved]=useState(false);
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
  const seen = current?.meta.seen;
  const preferences = feed?.meta.preferences ?? defaultChatPreferences;
  const subject = feed?.meta.subject;
  const typingCount = loadIssue ? 0 : current?.meta.typingCount ?? 0;
  const typing = useTyping(token, { kind, id });

  useEffect(() => {
    const controller = new AbortController();
    const scope = { kind, id };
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
    const fallback = window.setInterval(() => {
      if (stream.readyState !== EventSource.OPEN) void refresh();
    }, 8000);
    document.addEventListener("visibilitychange", refreshRef.current);
    void refresh();
    const visibilityHandler = refreshRef.current;
    return () => {
      controller.abort();
      stream.close();
      window.clearInterval(fallback);
      document.removeEventListener("visibilitychange", visibilityHandler);
    };
  }, [before, kind, id, page, token]);

  useEffect(() => {
    if (nearBottom && !before) live.current?.scrollTo({ top: live.current.scrollHeight, behavior: "instant" });
  }, [lastMessage, nearBottom, before]);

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

  async function manage(message:ApiChatMessage,action:string,value?:boolean){
    const body=action==="edit"?window.prompt("Edit message",message.body)?.trim():undefined;
    if(action==="edit" && !body)return;
    if((action==="hide" || action==="delete") && !window.confirm(action==="hide"?"Delete for me?":"Delete for everyone?"))return;
    try{
      if(action==="copy")await navigator.clipboard.writeText(message.body);
      else await changeRoomMessage(token,address,message._id,action,value,body);
      refreshRef.current();
    }catch{setActionIssue("Could not complete that action. Please try again.");}
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (readOnly || !body || closed || sendBusy) return;
    if (submission.current?.body !== body) submission.current = { body, id: crypto.randomUUID() };
    setSendBusy(true);
    setActionIssue("");
    typing.stop();
    try {
      await sendChatMessage(token, address, { body, clientMessageId: submission.current.id, replyTo:reply });
      setReply(undefined);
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

  return <main className="mobile-page live-chat-page">
    <CompactHeader title={caseTitle || room?.title || "Recovery chat"} onBack={onBack} />
    {subject && <ChatSubject item={subject} onPickup={onPickup} />}
    <div className="live-chat-toolbar">
      <p>{room ? <><UsersRound size={16} aria-hidden="true" /> Campus members</> : <><ShieldCheck size={16} aria-hidden="true" /> Owner & finder</>}
        {preferences.muted && <BellOff size={15} aria-label="Muted" />}</p>
      {!closed && <details className="chat-settings">
        <summary><Settings2 size={16} aria-hidden="true" /> Chat settings</summary>
        <fieldset disabled={settingsBusy || !current} aria-label="Chat settings">
          {(Object.keys(preferenceLabels) as (keyof ChatPreferences)[]).filter(option => kind !== "room" || option !== "readReceipts").map(option =>
            <label key={option}><input type="checkbox" checked={preferences[option]} onChange={event => void changePreference(option, event.target.checked)} /> {preferenceLabels[option]}</label>)}
          <label>Search this page<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
          {room && <label><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/> Saved on this page</label>}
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
          <p>{room ? room.description : "Use this chat to arrange collection for your approved claim."}</p></div>}
        {messages.map((message, index) => {
          if((saved&&!message.saved)||!message.body.toLowerCase().includes(search.trim().toLowerCase()))return null;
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
              {message.pinned && <small>Pinned</small>}
              {message.replyTo && <blockquote>{messages.find(m=>m._id===message.replyTo)?.body??"Original unavailable"}</blockquote>}
              <p>{message.body}</p>
              {message.editedAt && <small>Edited</small>}
              {room && <details className={styles.menu}>
                <summary>Actions {message.reactions?" · ♥ "+message.reactions:""}</summary>
                {!readOnly && <button type="button" onClick={()=>{setReply(message._id);document.getElementById("live-chat-draft")?.focus();}}>Reply</button>}
                <button type="button" onClick={()=>manage(message,"react",!message.reacted)}>{message.reacted?"Remove reaction":"React"}</button>
                <button type="button" onClick={()=>manage(message,"save",!message.saved)}>{message.saved?"Unsave":"Save"}</button>
                <button type="button" onClick={()=>manage(message,"copy")}>Copy</button>
                {session.user.role==="admin" && <button type="button" onClick={()=>manage(message,"pin",!message.pinned)}>{message.pinned?"Unpin":"Pin"}</button>}
                {message.mine && <button type="button" onClick={()=>manage(message,"edit")}>Edit</button>}
                <button type="button" onClick={()=>manage(message,"hide")}>Delete for me</button>
                {message.mine && <button type="button" onClick={()=>manage(message,"delete")}>Delete for everyone</button>}
              </details>}
              <div className="chat-bubble-meta">
                <time dateTime={message.createdAt}>{clock.format(time)}</time>
                {kind !== "room" && message._id === lastOwn?._id && <span>{seen && comparePosition(seen, message) >= 0 ? "Seen" : "Sent"}</span>}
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
      {readOnly && <p className="workflow-note">Only administrators can publish to this channel.</p>}
      {!closed && !flagging && !readOnly && <div className="live-chat-input">
        {reply && <p>Replying to {messages.find(m=>m._id===reply)?.body.slice(0,60)??"unavailable message"} <button type="button" onClick={()=>setReply(undefined)}>Cancel reply</button></p>}
        <p className="chat-typing" role="status">{typingCount > 0 && (room ? (typingCount === 1 ? "Someone is typing…" : `${typingCount} people are typing…`) : `${subject?.peerRole || "Someone"} is typing…`)}</p>
        {subject && <div className="chat-quick-replies" aria-label="Quick replies">
          {(subject.deskPickup ? [["At the desk", "I’m at the desk."], ["Opening hours?", "When is the desk open?"]]
            : [["At meeting point", "I’m at the meeting point."], ["Reschedule", "Can we reschedule?"]]).map(([label, reply]) =>
            <button key={label} type="button" className="secondary-app-button" disabled={sendBusy} onClick={() => setDraft(reply)}>{label}</button>)}
        </div>}
        {onProof && <button type="button" className="secondary-app-button" onClick={()=>{
          const draftBox=document.getElementById("live-chat-draft") as HTMLTextAreaElement;
          onProof(draft.slice(draftBox.selectionStart,draftBox.selectionEnd) || draft);
        }}>{draft?"Move to private proof":"Verify privately"}</button>}
        {/(?:\d{5,}|\b(?:pin|password|serial|secret|matric|stitches|threads)\b)/i.test(draft) &&
          <p role="alert">Keep identifying details out of chat. Use private verification.</p>}
        <form className="chat-compose" onSubmit={event => void send(event)}>
          <label className="sr-only" htmlFor="live-chat-draft">Write a message</label>
          <textarea id="live-chat-draft" rows={2} maxLength={2000} value={draft} onBlur={typing.stop}
            onChange={event => { setDraft(event.target.value); typing.update(preferences.typing && Boolean(event.target.value.trim())); }}
            placeholder="Write a message…" required disabled={sendBusy} />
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
      <p className="workflow-note">Open an approved recovery case to chat with the owner or finder.</p></main>;
  }
  return <LiveChat key={matchId} session={session} address={{ kind: "case", id: matchId }} onBack={onBack} onPickup={onPickup} showToast={showToast} />;
}
