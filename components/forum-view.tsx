"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, BookOpen, Flag, LayoutGrid, LockKeyhole, MessageCircle, Plus, Send, UsersRound, X } from "lucide-react";
import { CompactHeader, Pagination } from "@/components/campusfind-ui";
import { CampusStatusView } from "@/components/campus-status-view";
import { CampusFollowButton, CampusPeopleView } from "@/components/campus-people-view";
import { StudentProfileCard } from "@/components/profile-view";
import {
  createForumThread,
  sendChatMessage,
  flagForumContent,
  forumPageSize,
  getCampusProfile,
  getForumThread,
  listForumThreads,
  listForumTopics,
  replyToForumThread,
  type ApiForumFlag,
  type ApiForumReply,
  type ApiForumThread,
  type ApiForumThreadDetail,
  type ApiForumTopic,
  type ApiSession,
  type CampusPeopleQuery,
} from "@/lib/api";
import { demoEnabled } from "@/lib/client-config";
import type { CampusMemberScope } from "@/server/src/config/profile-options";

const demoTopics: ApiForumTopic[] = [
  { _id: "demo-fun", slug: "fun-and-interests", title: "Fun & Interests", description: "Campus life, hobbies, events, recommendations, and light-hearted conversation.", kind: "fun", position: 1, threadCount: 1 },
  { _id: "demo-study", slug: "studies-and-study-groups", title: "Studies & Study Groups", description: "Find study partners, share learning tips, and discuss classes and projects.", kind: "studies", position: 2, threadCount: 1 },
];

const demoThreads: ApiForumThread[] = [
  { _id: "demo-thread-fun", topic: "demo-fun", author: { _id: "demo-author", fullName: "CampusFind Student" }, title: "What is your favourite quiet spot on campus?", body: "Share a place where you like to relax, read, or enjoy a little fresh air between classes.", status: "open", replyCount: 2, createdAt: "2026-11-11T10:00:00.000Z", lastActivityAt: "2026-11-11T11:00:00.000Z" },
  { _id: "demo-thread-study", topic: "demo-study", author: { _id: "demo-author", fullName: "CampusFind Student" }, title: "Looking for a weekend study group", body: "I am revising introductory computer science and would like to form a small, friendly study group.", status: "open", replyCount: 1, createdAt: "2026-11-10T10:00:00.000Z", lastActivityAt: "2026-11-11T09:00:00.000Z" },
];

const demoReplies: Record<string, ApiForumReply[]> = {
  "demo-thread-fun": [
    { _id: "demo-reply-1", thread: "demo-thread-fun", author: { _id: "demo-friend-1", fullName: "A CampusFind student" }, body: "The gardens near the library are lovely after a morning lecture.", status: "visible", createdAt: "2026-11-11T10:30:00.000Z" },
    { _id: "demo-reply-2", thread: "demo-thread-fun", author: { _id: "demo-friend-2", fullName: "Another student" }, body: "I like the shaded benches by the main auditorium.", status: "visible", createdAt: "2026-11-11T11:00:00.000Z" },
  ],
  "demo-thread-study": [
    { _id: "demo-reply-3", thread: "demo-thread-study", author: { _id: "demo-friend-3", fullName: "A CampusFind student" }, body: "Count me in. We could meet at the library on Saturday morning.", status: "visible", createdAt: "2026-11-11T09:00:00.000Z" },
  ],
};

function authorName(author: ApiForumThread["author"] | ApiForumReply["author"]) {
  return !author || typeof author === "string" ? "CampusFind student" : author.fullName;
}

function ForumMemberProfile({ id, viewerId, token, onBack }: { id: string; viewerId: string; token: string; onBack: () => void }) {
  const [profile, setProfile] = useState<Awaited<ReturnType<typeof getCampusProfile>>>();
  const [error, setError] = useState("");
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    page.current?.closest(".app-scroll")?.scrollTo({ top: 0, behavior: "instant" });
    void getCampusProfile(token, id).then((result) => { if (active) setProfile(result); })
      .catch((issue) => { if (active) setError(issue instanceof Error ? issue.message : "The campus profile could not be opened."); });
    return () => { active = false; };
  }, [id, token]);
  return <main ref={page} className="mobile-page student-profile-page student-profile-preview">
    <CompactHeader title="Campus profile" onBack={onBack} />
    {profile ? <StudentProfileCard profile={profile} memberId={id} label="Verified campus member"
      actions={id !== viewerId && <CampusFollowButton token={token} id={id} name={profile.fullName} following={profile.isFollowing}
        onChange={isFollowing => setProfile(current => current && { ...current, isFollowing })} />} />
      : <p className="workflow-note" role={error ? "alert" : "status"}>{error || "Opening campus profile…"}</p>}
  </main>;
}

function dateLabel(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

type TopicFilter = string | null;
type FlagTarget = { type: Exclude<ApiForumFlag["targetType"], "room_message">; id: string };
type Feed = { key: string; data: ApiForumThread[]; total: number; error?: string };
type OpenDiscussion = { id: string; data?: ApiForumThreadDetail; error?: string; nextPage?: number };

function topicLabel(topic: ApiForumTopic) {
  if (topic.slug === "fun-and-interests") return "Campus life";
  if (topic.slug === "studies-and-study-groups") return "Study groups";
  return topic.title;
}

function TopicIcon({ kind, size = 18 }: { kind: ApiForumTopic["kind"]; size?: number }) {
  return kind === "studies" ? <BookOpen size={size} aria-hidden="true" /> : <MessageCircle size={size} aria-hidden="true" />;
}

const CampusLifeChat = dynamic(() => import("./chat-view").then(module => module.CampusLifeChat));

function CampusComposer({ token, onOpen }: { token: string; onOpen: () => void }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ body: string; clientMessageId: string } | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      // A retry after a lost response must resolve to the original room message.
      if (pending.current?.body !== body) pending.current = { body, clientMessageId: crypto.randomUUID() };
      await sendChatMessage(token, { kind: "room", id: "campus-life" }, pending.current);
      pending.current = null;
      setDraft("");
      if (form.isConnected) onOpen();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Message could not be sent. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="campus-composer" aria-label="Campus Life chat" onSubmit={send}>
    <div className="campus-composer-heading">
      <label htmlFor="campus-message">Campus Life</label>
      <button type="button" onClick={onOpen} disabled={busy}>Open chat</button>
    </div>
    <p id="campus-audience">Visible to campus members. Keep claim details in private chat.</p>
    <div className="campus-message-row">
      <textarea id="campus-message" aria-describedby="campus-audience" rows={1} maxLength={2000}
        value={draft} disabled={busy} required placeholder="Write a message…"
        onChange={event => { setDraft(event.target.value); setError(""); }} />
      <button type="submit" aria-label="Send to Campus Life" disabled={busy || !draft.trim()}>
        <Send size={19} aria-hidden />
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function ForumBanner({ guest, onAction }: { guest: boolean; onAction: () => void }) {
  return <header className="forum-banner">
    <div>
      <h1>Campus <em>community</em></h1>
      <p>Share an update, start a discussion or find people to study with.</p>
    </div>
    <button type="button" className="forum-banner-action" onClick={onAction}>
      {guest ? <LockKeyhole size={17} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
      {guest ? "Sign in to join" : "New discussion"}
    </button>
  </header>;
}

function ThreadMeta({ thread }: { thread: ApiForumThread }) {
  return <span className="forum-thread-meta">
    <span><MessageCircle size={15} aria-hidden="true" />{thread.replyCount} {thread.replyCount === 1 ? "reply" : "replies"}</span>
    {thread.status === "locked" && <span><LockKeyhole size={14} aria-hidden="true" />Closed</span>}
  </span>;
}

function ForumFlagDialog({ token, target, onClose, onSent }: {
  token: string; target: FlagTarget; onClose: () => void; onSent: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const reason = fields.get("reason") as ApiForumFlag["reason"];
    const details = String(fields.get("details") ?? "").trim();
    setBusy(true);
    setError("");
    try {
      await flagForumContent(token, target.type, target.id, { reason, ...(details && { details }) });
      onSent();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Your report could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="forum-flag-dialog" aria-labelledby="forum-flag-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={submit}>
      <header><h2 id="forum-flag-title">Report {target.type === "thread" ? "discussion" : target.type}</h2><button type="button" className="round-icon" aria-label="Close report form" disabled={busy} onClick={onClose}><X size={17} /></button></header>
      <p>Your report goes to campus moderators privately.</p>
      <div className="forum-field"><label htmlFor="forum-flag-reason">Reason</label><select id="forum-flag-reason" name="reason" defaultValue="other"><option value="spam">Spam</option><option value="harassment">Harassment or bullying</option><option value="personal_information">Personal information</option><option value="unsafe">Unsafe content</option><option value="other">Other concern</option></select></div>
      <label><span>Details (optional)</span><textarea name="details" maxLength={500} rows={3} /></label>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <button type="submit" className="primary-app-button" disabled={busy}>{busy ? "Sending…" : "Send report"}</button>
    </form>
  </dialog>;
}

export default function ForumView({
  session, initialThreadId, initialProfileId, onSignIn, onRooms, onStudyGroups, onOpenGroup, showToast,
}: {
  session: ApiSession | null;
  initialThreadId?: string | null;
  initialProfileId?: string | null;
  onSignIn: () => void;
  onRooms: () => void;
  onStudyGroups: () => void;
  onOpenGroup: (id: string) => void;
  showToast: (message: string) => void;
}) {
  const previewMode = demoEnabled;
  const token = previewMode ? undefined : session?.token;
  const [directory, setDirectory] = useState<{ topics: ApiForumTopic[]; error?: string }>();
  const [localThreads, setLocalThreads] = useState(demoThreads);
  const [localReplies, setLocalReplies] = useState(demoReplies);
  const [filter, setFilter] = useState<TopicFilter>(null);
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [feed, setFeed] = useState<Feed>();
  const [selectedId, setSelectedId] = useState(initialThreadId ?? null);
  const [discussion, setDiscussion] = useState<OpenDiscussion>();
  const [campusProfileId, setCampusProfileId] = useState(initialProfileId ?? null);
  const [chatOpen, setChatOpen] = useState(false);
  const [communityView, setCommunityView] = useState<"feed" | "people">("feed");
  const [peopleQuery, setPeopleQuery] = useState<CampusPeopleQuery>({ q: "", page: 1, scope: "campus" });
  const [statusScope, setStatusScope] = useState<CampusMemberScope>("campus");
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTopic, setComposeTopic] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [flagTarget, setFlagTarget] = useState<FlagTarget | null>(null);
  const composerTitle = useRef<HTMLInputElement>(null);
  const forumHeading = useRef<HTMLHeadingElement>(null);
  const communityPage = useRef<HTMLElement>(null);
  const currentKey = `${filter ?? ""}/${page}/${revision}`;
  const peopleVisible = token !== undefined && communityView === "people";

  useEffect(() => {
    if (token === undefined) return;
    const controller = new AbortController();
    void listForumTopics(token, controller.signal).then(topics => {
      if (!controller.signal.aborted) setDirectory({ topics });
    }).catch(issue => {
      if (!controller.signal.aborted) setDirectory({ topics: [], error: issue instanceof Error ? issue.message : "Topics could not be loaded." });
    });
    return () => controller.abort();
  }, [token, revision]);

  useEffect(() => {
    if (token === undefined || peopleVisible || selectedId || campusProfileId) return;
    const controller = new AbortController();
    void listForumThreads(token, { slug: filter ?? undefined, page, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setFeed({ key: currentKey, data: result.data, total: result.meta.total });
    }).catch(issue => {
      if (!controller.signal.aborted) setFeed({ key: currentKey, data: [], total: 0, error: issue instanceof Error ? issue.message : "Discussions could not be loaded." });
    });
    return () => controller.abort();
  }, [token, filter, page, currentKey, peopleVisible, selectedId, campusProfileId]);

  useEffect(() => {
    if (token === undefined || !selectedId) return;
    const controller = new AbortController();
    void getForumThread(token, selectedId, 1, controller.signal).then(({ data, meta }) => {
      if (!controller.signal.aborted) setDiscussion({ id: selectedId, data, nextPage: meta.total > meta.limit ? 2 : undefined });
    }).catch(issue => {
      if (!controller.signal.aborted) setDiscussion({ id: selectedId, error: issue instanceof Error ? issue.message : "This discussion could not be opened." });
    });
    return () => controller.abort();
  }, [token, selectedId, revision]);

  const directoryTopics = previewMode ? demoTopics : directory?.topics ?? [];
  const topics = previewMode ? directoryTopics.map(topic => ({
    ...topic, threadCount: localThreads.filter(thread => thread.topic === topic._id).length,
  })) : directoryTopics;
  const activeTopic = topics.find(topic => topic.slug === filter);
  const currentFeed = feed?.key === currentKey ? feed : undefined;
  const previewThreads = previewMode ? localThreads.filter(thread => !filter || thread.topic === activeTopic?._id)
    .toSorted((left, right) => right.lastActivityAt.localeCompare(left.lastActivityAt)) : [];
  const visibleThreads = previewMode ? previewThreads.slice((page - 1) * forumPageSize, page * forumPageSize) : currentFeed?.data ?? [];
  const total = previewMode ? previewThreads.length : currentFeed?.total ?? 0;
  const loading = !previewMode && !currentFeed;
  const localDetail = previewMode ? localThreads.find(thread => thread._id === selectedId) : undefined;
  const detailResult = discussion?.id === selectedId ? discussion : undefined;
  const detail = localDetail ? { thread: localDetail, replies: localReplies[localDetail._id] ?? [] } : detailResult?.data;
  const readyThreadId = detail?.thread._id;

  useEffect(() => {
    if (readyThreadId) forumHeading.current?.focus();
  }, [readyThreadId]);

  useEffect(() => {
    if (!selectedId && composeOpen && topics.length) composerTitle.current?.focus();
  }, [selectedId, composeOpen, topics.length]);

  function selectFilter(slug: TopicFilter) {
    setFilter(slug);
    setPage(1);
  }

  function openComposer() {
    setCommunityView("feed");
    setComposeTopic(activeTopic?.slug ?? "");
    setFormError("");
    setComposeOpen(true);
  }

  function openPeople() {
    setCommunityView("people");
    communityPage.current?.closest(".app-scroll")?.scrollTo({ top: 0, behavior: "instant" });
  }

  function closeComposer() {
    setFormError("");
    setComposeOpen(false);
  }

  function openThread(id: string) {
    setReplyBody("");
    setFormError("");
    setSelectedId(id);
    setDiscussion(undefined);
  }

  function closeThread() {
    setSelectedId(null);
    setFormError("");
  }

  async function submitThread(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const topic = topics.find(item => item.slug === composeTopic);
    if (!topic || !title.trim() || !body.trim() || busy) return;
    setBusy(true);
    setFormError("");
    try {
      const input = { title: title.trim(), body: body.trim() };
      const now = new Date().toISOString();
      const thread: ApiForumThread = token !== undefined ? await createForumThread(token, topic.slug, input) : {
        ...input, _id: `demo-thread-${crypto.randomUUID()}`, topic: topic._id,
        author: { _id: session?.user.id ?? "demo-user", fullName: session?.user.fullName ?? "CampusFind Student" },
        status: "open", replyCount: 0, createdAt: now, lastActivityAt: now,
      };
      if (previewMode) setLocalThreads(items => [thread, ...items]);
      closeComposer();
      setComposeTopic("");
      setTitle("");
      setBody("");
      setPage(1);
      refresh(value => value + 1);
      openThread(thread._id);
      showToast("Discussion posted");
    } catch (issue) {
      setFormError(issue instanceof Error ? issue.message : "Your discussion could not be posted.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMoreReplies() {
    if (token === undefined || !detailResult?.nextPage || !detail || busy) return;
    setBusy(true);
    try {
      const { data, meta } = await getForumThread(token, detailResult.id, detailResult.nextPage);
      const byId = new Map([...detail.replies, ...data.replies].map(reply => [reply._id, reply]));
      const replies = [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a._id.localeCompare(b._id));
      setDiscussion({
        id: detailResult.id,
        data: { thread: data.thread, replies },
        nextPage: meta.page * meta.limit < meta.total ? meta.page + 1 : undefined,
      });
    } catch (issue) {
      showToast(issue instanceof Error ? issue.message : "More replies could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || busy || !replyBody.trim()) return;
    setBusy(true);
    setFormError("");
    try {
      const threadId = detail.thread._id;
      const reply: ApiForumReply = token !== undefined ? await replyToForumThread(token, threadId, replyBody.trim()) : {
        _id: `demo-reply-${crypto.randomUUID()}`, thread: threadId,
        author: { _id: session?.user.id ?? "demo-user", fullName: session?.user.fullName ?? "CampusFind Student" },
        body: replyBody.trim(), status: "visible", createdAt: new Date().toISOString(),
      };
      const update = (thread: ApiForumThread) => thread._id === threadId
        ? { ...thread, replyCount: thread.replyCount + 1, lastActivityAt: reply.createdAt } : thread;
      if (previewMode) {
        setLocalReplies(items => ({ ...items, [threadId]: [...(items[threadId] ?? []), reply] }));
        setLocalThreads(items => items.map(update));
      } else {
        setDiscussion(current => current?.id === threadId && current.data ? {
          ...current, data: { thread: update(current.data.thread), replies: [...current.data.replies, reply] },
        } : current);
        setFeed(current => current ? { ...current, data: current.data.map(update).toSorted((left, right) => right.lastActivityAt.localeCompare(left.lastActivityAt)) } : current);
      }
      setReplyBody("");
      showToast("Reply posted");
    } catch (issue) {
      setFormError(issue instanceof Error ? issue.message : "Your reply could not be posted.");
    } finally {
      setBusy(false);
    }
  }

  function authorLabel(author: ApiForumThread["author"]) {
    return token !== undefined && author && typeof author !== "string" && /^[a-f\d]{24}$/i.test(author._id)
      ? <button type="button" className="forum-author-profile" onClick={() => setCampusProfileId(author._id)}>{author.fullName}</button>
      : authorName(author);
  }

  if (chatOpen && session && token !== undefined) {
    return <CampusLifeChat session={session} onBack={() => setChatOpen(false)} showToast={showToast} />;
  }
  if (token === undefined && campusProfileId && !previewMode) return <main className="mobile-page student-profile-page student-profile-preview">
    <CompactHeader title="Campus profile" onBack={() => setCampusProfileId(null)} />
    <section className="guest-profile">
      <h2>Sign in to view this campus profile</h2>
      <p>Use your campus account to open the shared profile.</p>
      <button className="primary-app-button" type="button" onClick={onSignIn}>Sign in</button>
    </section>
  </main>;

  if (token === undefined && !previewMode) return <main className="mobile-page forum-page">
    <ForumBanner guest onAction={onSignIn} />
    <section className="forum-guest-topics" aria-label="Forum topics">
      {demoTopics.map(topic => <article className="forum-guest-topic" key={topic.slug}>
        <span className={`forum-topic-icon ${topic.kind}`}><TopicIcon kind={topic.kind} size={22} /></span>
        <div><h2>{topicLabel(topic)}</h2><p>{topic.kind === "studies" ? "Find study partners and ask about classes." : "Talk about events, hobbies and life at university."}</p></div>
      </article>)}
    </section>
  </main>;

  if (campusProfileId && token !== undefined && session) return <ForumMemberProfile key={campusProfileId} id={campusProfileId}
    viewerId={session.user.id} token={token} onBack={() => setCampusProfileId(null)} />;

  const detailTopic = detail && (typeof detail.thread.topic === "object"
    ? detail.thread.topic : topics.find(topic => topic._id === detail.thread.topic));
  const formTopic = topics.find(topic => topic.slug === composeTopic);
  return <main ref={communityPage} className={`mobile-page forum-page${selectedId ? " forum-reading" : ""}`}>
    {selectedId ? <>
      <button type="button" className="forum-back" disabled={busy} onClick={closeThread}><ArrowLeft size={17} aria-hidden="true" />Back to discussions</button>
      {detail ? <section className="forum-detail" aria-labelledby="forum-thread-title">
        <article className="forum-original-post">
          {detailTopic && <span className="forum-topic-tag"><TopicIcon kind={detailTopic.kind} size={14} />{topicLabel(detailTopic)}</span>}
          <h1 id="forum-thread-title" ref={forumHeading} tabIndex={-1}>{detail.thread.title}</h1>
          <div className="forum-thread-author">{authorLabel(detail.thread.author)} <time dateTime={detail.thread.createdAt}>{dateLabel(detail.thread.createdAt)}</time></div>
          <p>{detail.thread.body}</p>
          {token !== undefined && <button type="button" className="forum-report-button" onClick={() => setFlagTarget({ type: "thread", id: detail.thread._id })}><Flag size={15} aria-hidden="true" />Report discussion</button>}
        </article>
        <h2 className="forum-replies-heading">{detail.thread.replyCount} {detail.thread.replyCount === 1 ? "reply" : "replies"}</h2>
        {detail.replies.map(reply => <article className="forum-reply-card" key={reply._id}>
          <div className="forum-thread-author">{authorLabel(reply.author)} <time dateTime={reply.createdAt}>{dateLabel(reply.createdAt)}</time></div>
          <p>{reply.body}</p>
          {token !== undefined && <button type="button" className="forum-report-button" onClick={() => setFlagTarget({ type: "reply", id: reply._id })}><Flag size={14} aria-hidden="true" />Report reply</button>}
        </article>)}
        {detailResult?.nextPage && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => void loadMoreReplies()}>Load more replies</button>}
        {detail.thread.status === "locked" ? <p className="forum-locked-note"><LockKeyhole size={16} aria-hidden="true" />Replies are closed.</p> :
          <form className="forum-reply-form" onSubmit={submitReply}>
            <label htmlFor="forum-reply">Your reply</label>
            <textarea id="forum-reply" value={replyBody} onChange={event => setReplyBody(event.target.value)} maxLength={2000} rows={3} required />
            <span className="forum-form-note">Keep phone numbers and email addresses out of the forum.</span>
            {formError && <p className="workflow-error" role="alert">{formError}</p>}
            <button type="submit" className="primary-app-button" disabled={busy || !replyBody.trim()}>{busy ? "Sending…" : "Reply"}<Send size={16} aria-hidden="true" /></button>
          </form>}
      </section> : detailResult?.error ? <div className="forum-empty"><p role="alert">{detailResult.error}</p><button type="button" className="secondary-app-button" onClick={() => refresh(value => value + 1)}>Try again</button></div>
        : <p className="workflow-note" role="status">Opening discussion…</p>}
    </> : <>
      {token !== undefined && <nav className="community-views" aria-label="Community views">
        <button type="button" aria-pressed={!peopleVisible} onClick={() => setCommunityView("feed")}><MessageCircle size={18} aria-hidden="true" /> Feed</button>
        <button type="button" aria-pressed={peopleVisible} onClick={openPeople}><UsersRound size={18} aria-hidden="true" /> People</button>
        <button type="button" onClick={onStudyGroups}><BookOpen size={18} aria-hidden="true" /> Study groups</button>
        <button type="button" onClick={onRooms}><MessageCircle size={18} aria-hidden="true" /> Rooms</button>
      </nav>}
      {peopleVisible && token !== undefined ? <CampusPeopleView token={token} query={peopleQuery} onQuery={setPeopleQuery} onProfile={setCampusProfileId} /> : <>
        {token !== undefined ? <>
          <div className="community-heading">
            <h1>Community</h1>
            <button className="forum-banner-action" type="button" onClick={openComposer}>
              <Plus size={16} aria-hidden /> New discussion
            </button>
          </div>
          <CampusComposer token={token} onOpen={() => setChatOpen(true)} />
        </> : <ForumBanner guest={false} onAction={openComposer} />}
        {token !== undefined && session && (
          <CampusStatusView token={token} memberId={session.user.id} scope={statusScope} onScope={setStatusScope} onPeople={openPeople} onProfile={setCampusProfileId}
            onReport={id => setFlagTarget({ type: "status", id })} onGroup={onOpenGroup} showToast={showToast} />
        )}
        {previewMode && <p className="forum-preview-note">Preview mode. New posts and replies stay in this session.</p>}
        <div className="forum-workspace">
          <nav className="forum-topics" aria-label="Discussion topics">
            <button type="button" aria-pressed={!filter} onClick={() => selectFilter(null)}><LayoutGrid size={18} aria-hidden="true" /><span>All topics</span></button>
            {topics.map(topic => <button type="button" key={topic.slug} aria-pressed={filter === topic.slug} onClick={() => selectFilter(topic.slug)}>
              <TopicIcon kind={topic.kind} /><span>{topicLabel(topic)}</span><small>{topic.threadCount ?? 0}</small>
            </button>)}
          </nav>
          <section className="forum-feed" aria-labelledby="forum-feed-title">
            {token !== undefined && filter === "studies-and-study-groups" && <div className="forum-groups-link">
              <button type="button" className="secondary-app-button" onClick={onStudyGroups}>Browse study group invites</button>
            </div>}
            {directory?.error && <p className="workflow-error" role="alert">{directory.error} <button className="forum-text-button" type="button" onClick={() => refresh(value => value + 1)}>Retry</button></p>}
            {composeOpen && <form className="forum-compose-card" onSubmit={submitThread} aria-labelledby="forum-compose-title">
              <h2 id="forum-compose-title">New discussion</h2>
              <div className="forum-field"><label htmlFor="forum-compose-topic">Topic</label><select id="forum-compose-topic" value={composeTopic} onChange={event => setComposeTopic(event.target.value)} required>
                <option value="">{topics.length ? "Choose a topic" : "Topics unavailable"}</option>
                {topics.map(topic => <option key={topic.slug} value={topic.slug}>{topicLabel(topic)}</option>)}
              </select></div>
              <label><span>Title</span><input ref={composerTitle} value={title} onChange={event => setTitle(event.target.value)} minLength={5} maxLength={120} required /></label>
              <label><span>Message</span><textarea value={body} onChange={event => setBody(event.target.value)} minLength={10} maxLength={3000} rows={4} required /></label>
              <span className="forum-form-note">Keep phone numbers and email addresses out of the forum.</span>
              {formError && <p className="workflow-error" role="alert">{formError}</p>}
              <div className="forum-form-actions"><button type="button" className="secondary-app-button" disabled={busy} onClick={closeComposer}>Cancel</button><button type="submit" className="primary-app-button" disabled={busy || !formTopic}>{busy ? "Posting…" : "Post discussion"}<Send size={16} aria-hidden="true" /></button></div>
            </form>}
            <header className="forum-feed-heading">
              <h2 id="forum-feed-title">{activeTopic ? topicLabel(activeTopic) : "Recent discussions"}</h2>
              {!loading && !currentFeed?.error && total > 0 && <span>{total} {total === 1 ? "discussion" : "discussions"}</span>}
            </header>
            {loading ? <p className="workflow-note" role="status">Loading discussions…</p> :
              currentFeed?.error ? <div className="forum-empty"><p role="alert">{currentFeed.error}</p><button type="button" className="secondary-app-button" onClick={() => refresh(value => value + 1)}>Try again</button></div> :
              visibleThreads.length ? <div className="forum-thread-list">{visibleThreads.map(thread => {
                const topic = typeof thread.topic === "object" ? thread.topic : topics.find(item => item._id === thread.topic);
                return <article className="forum-thread-card" key={thread._id}>
                  <button type="button" className="forum-thread-open" onClick={() => openThread(thread._id)}>
                    {topic && <span className="forum-topic-tag"><TopicIcon kind={topic.kind} size={14} />{topicLabel(topic)}</span>}
                    <strong>{thread.title}</strong>
                    <span className="forum-thread-excerpt">{thread.body}</span>
                    <span className="forum-thread-foot"><span className="forum-thread-author">{authorName(thread.author)} <time dateTime={thread.lastActivityAt}>{dateLabel(thread.lastActivityAt)}</time></span><ThreadMeta thread={thread} /></span>
                  </button>
                </article>;
              })}</div> : <div className="forum-empty">
                <span className="forum-topic-icon studies"><MessageCircle size={21} aria-hidden="true" /></span>
                <h3>{page > 1 ? "No more discussions" : "Start the first discussion"}</h3>
                {page === 1 && <p>Ask a question or invite other students to study.</p>}
                {page === 1 && !composeOpen && <button type="button" className="secondary-app-button" onClick={openComposer}><Plus size={17} aria-hidden="true" />New discussion</button>}
              </div>}
            {!loading && !currentFeed?.error && <Pagination label="Discussion pages" page={page} pageCount={Math.min(500, Math.ceil(total / forumPageSize))} onPage={setPage} />}
          </section>
        </div>
      </>}
    </>}
    {flagTarget && token !== undefined && <ForumFlagDialog key={flagTarget.id} target={flagTarget} token={token} onClose={() => setFlagTarget(null)}
      onSent={() => { setFlagTarget(null); showToast("Report sent to campus moderators"); }} />}
  </main>;
}
