"use client";

import { CommunityInbox } from "./community-inbox";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import dynamic from "next/dynamic";
import { AccountSettingsView } from "@/components/account-settings-view";
import { AlertsView } from "@/components/alerts-view";
import { AlertSettingsView } from "@/components/alert-settings-view";
import { AuthSheet, type AuthReason } from "@/components/auth-sheet";
import { CampusCardView } from "@/components/campus-card-view";
import { CampusHeader, OnboardingScreen, SplashScreen, WelcomeScreen } from "@/components/campusfind-shell";
import { directEnabled, type Destination } from "@/lib/direct";
import { DirectView } from "./direct-view";
import { ClaimStartView } from "@/components/claim-start-view";
import ForumView from "@/components/forum-view";
import { MyReportsView } from "@/components/my-reports-view";
import { ProfileEditor, ProfileView } from "@/components/profile-view";
import { RecoveryCasesView } from "@/components/recovery-cases-view";
import { StudyGroupsView } from "@/components/study-groups-view";
import { StudyTrackerView } from "@/components/study-tracker-view";
import { SavedSearchesView } from "@/components/saved-searches-view";
import type { ReportWatchInput } from "@/lib/api";
import type { MatchFeedbackReason } from "@/server/src/config/match-feedback";
import { ClaimView, HandoverView, MatchView, NoMatchView } from "@/components/recovery-views";
import { CreateView } from "@/components/report-create-view";
import { ReportEditView } from "@/components/report-edit-view";
import { BrowseView, DetailView } from "@/components/report-views";
import { useNotifications } from "@/components/use-notifications";
import { ConnectionStatus, useConnectionStatus } from "@/components/connection-status";
import {
  apiConfigured,
  ApiRequestError,
  appleSignInEnabled,
  dismissMatch,
  getCaseAttention,
  getCurrentSession,
  getPublicReport,
  getReportingStation,
  getMatch,
  getMyClaim,
  getMyProfile,
  listMyMatches,
  listMyReports,
  logout,
  publishReport,
  readSessionHint,
  releaseUpload,
  removeSession,
  restoreSession,
  staffLockChannel,
  requestPasswordReset,
  resendEmailVerification,
  resetPassword,
  saveSession,
  sessionExpiredEvent,
  sessionStorageKey,
  startOAuth,
  startOAuthLink,
  uploadFile,
  verifyEmail,
  type ApiMatch,
  type ApiReport,
  type RecoveryCase,
  type ApiSession,
} from "@/lib/api";
import { featuredMatch, seedReports } from "@/lib/demo-data";
import { demoEnabled } from "@/lib/client-config";
import { mapApiReport, reportOwnerId } from "@/lib/report-mapping";
import { clearReportDraft, restoreReportDraft, saveReportDraft } from "@/lib/report-draft";
import type { CreatePrefill, ItemCategory, ItemReport, ReportType, Screen } from "@/lib/types";
import { resolveProfileTheme, profileThemeStoragePrefix, type ProfileDetails } from "@/server/src/config/profile-options";

type EntryPhase = "splash" | "welcome" | "onboarding" | "app";

const ONBOARDING_KEY = "campusfind_mobile_onboarding_v1";

const topLevelScreens: Screen[] = ["home", "reports", "cases", "forum", "profile"];

function ViewLoading() {
  return <p className="mobile-page workflow-note" role="status">Opening view…</p>;
}

function ViewUnavailable() {
  return (
    <section className="mobile-page">
      <p className="workflow-note" role="status">This view couldn’t load. Try reloading when you’re connected.</p>
      <button type="button" className="secondary-app-button" onClick={() => window.location.reload()}>Reload CampusFind</button>
    </section>
  );
}

const AdminView = dynamic(
  () => import("@/components/claim-review-view").then(module => module.AdminView, () => ViewUnavailable),
  { loading: ViewLoading },
);
const ChatView = dynamic(
  () => import("@/components/chat-view").then(module => module.ChatView, () => ViewUnavailable),
  { loading: ViewLoading },
);
const BelongingsView = dynamic(
  () => import("@/components/belongings-view").then(module => module.BelongingsView, () => ViewUnavailable),
  { loading: ViewLoading },
);

export default function CampusFindApp() {
  const connection = useConnectionStatus();
  const connectionRevision = connection.revision;
  const [entry, setEntry] = useState<EntryPhase>("splash");
  const [slide, setSlide] = useState(0);
  const [destination,setDestination]=useState<Destination>();
  const [caseOrigin,setCaseOrigin]=useState<Screen>("cases");
  function startDirect(next:Destination){
    setDestination(next);
    setCaseOrigin(screen);
    requireAccount("direct","claim");
  }
  const [screen, setScreen] = useState<Screen>("reports");
  const [session, setSession] = useState<ApiSession | null>(null);
  const [sessionChange, setSessionChange] = useState(0);
  const [profileResult, setProfileResult] = useState<{ accountId: string; data?: ProfileDetails; error?: string }>();
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [profileEditorOrigin, setProfileEditorOrigin] = useState<"profile" | "settings" | "campus-card">("profile");
  const [caseAttention, setCaseAttention] = useState<{ accountId: string; needed: boolean }>();
  const [reports, setReports] = useState(demoEnabled ? seedReports : []);
  const [browseSearch, setBrowseSearch] = useState("");
  const [browseCategory, setBrowseCategory] = useState<ItemCategory | "All">("All");
  const [browseType, setBrowseType] = useState<ReportType | "all">("all");
  const [browseLandmark, setBrowseLandmark] = useState("");
  const [browseViewKey, setBrowseViewKey] = useState(0);
  const [watchOrigin, setWatchOrigin] = useState<"reports" | "notifications">("reports");
  const [watchDraft, setWatchDraft] = useState<ReportWatchInput>();
  const [createPrefill, setCreatePrefill] = useState<CreatePrefill | null>(null);
  const [alertsPanel, setAlertsPanel] = useState(false);
  const alertsDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (alertsPanel) alertsDialog.current?.showModal(); }, [alertsPanel]);
  const [alertsOrigin, setAlertsOrigin] = useState<Screen>("reports");
  const [dismissBusy, setDismissBusy] = useState(false);
  const [matches, setMatches] = useState<ApiMatch[]>([]);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [claimTarget, setClaimTarget] = useState<ItemReport | null>(null);
  const [postingForClaim, setPostingForClaim] = useState(false);
  const [claimFromBrowse, setClaimFromBrowse] = useState(false);
  const [linkedMatch, setLinkedMatch] = useState<ApiMatch | null>(null);
  const [activeHandoverId, setActiveHandoverId] = useState<string | null>(null);
  const [chatMatchId, setChatMatchId] = useState<string | null>(null);
  const [chatOrigin, setChatOrigin] = useState<"match" | "notifications">("match");
  const [handoverFromChat, setHandoverFromChat] = useState(false);
  const [discussions,setDiscussions]=useState(false);
  const [forumThreadId, setForumThreadId] = useState<string | null>(null);
  const [forumProfileId, setForumProfileId] = useState<string | null>(null);
  const [studyGroupView, setStudyGroupView] = useState<{ mine: boolean; id?: string; origin: Screen }>({ mine: false, origin: "forum" });
  const notifications = useNotifications(session, connectionRevision);
  const [selectedReport, setSelectedReport] = useState<ItemReport | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<"home" | "reports" | "my-reports">("home");
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [reportListVersion, setReportListVersion] = useState(0);
  const [casesOrigin, setCasesOrigin] = useState<"home" | "profile" | "my-reports" | "notifications">("home");
  const [caseReportId, setCaseReportId] = useState<string>();
  const [recoveryFromCases, setRecoveryFromCases] = useState(false);
  const [alertSettingsOrigin, setAlertSettingsOrigin] = useState<"notifications" | "settings">("notifications");
  const [authReason, setAuthReason] = useState<AuthReason | null>(null);
  const [protectedDestination, setProtectedDestination] = useState<Screen>("reports");
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const detailReturnScroll = useRef(0);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const pendingLink = useRef<AbortController>(undefined);
  const showToast = useCallback((message: string) => setToast({ message }), []);
  const accountId = session?.user.id;
  const accountToken = session?.token;
  const profile = profileResult?.accountId === accountId ? profileResult?.data ?? null : null;

  useEffect(() => {
    if (entry === "splash") return;
    let mode = profile?.theme ?? "system";
    if (accountId) {
      const key = profileThemeStoragePrefix + accountId;
      try {
        if (profile?.theme) localStorage.setItem(key, profile.theme);
        else mode = resolveProfileTheme(localStorage.getItem(key));
      } catch { /* The device setting is the default when storage is unavailable. */ }
    }
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = mode === "system" ? (scheme.matches ? "dark" : "light") : mode;
    };
    apply();
    scheme.addEventListener("change", apply);
    return () => scheme.removeEventListener("change", apply);
  }, [accountId, entry, profile?.theme]);

  useEffect(() => {
    if (!apiConfigured || !accountId || accountToken === undefined || accountToken === "campusfind-demo-session") return;
    let alive = true;
    void getMyProfile(accountToken).then((data) => { if (alive) setProfileResult({ accountId, data }); })
      .catch((issue) => { if (alive) setProfileResult({ accountId, error: issue instanceof Error ? issue.message : "Your profile could not be opened." }); });
    return () => { alive = false; };
  }, [accountId, accountToken, profileAttempt, connectionRevision]);

  useEffect(() => {
    if (!apiConfigured || !accountId || accountToken === undefined || accountToken === "campusfind-demo-session") return;
    let alive = true;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void getCaseAttention(accountToken).then((needed) => { if (alive) setCaseAttention({ accountId, needed }); }).catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [accountId, accountToken, screen, connectionRevision]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!apiConfigured || session || new URLSearchParams(window.location.search).get("oauth") === "success") return;
    const controller = new AbortController();
    void restoreSession(controller.signal).then(next => {
      if (controller.signal.aborted) return;
      if (!next) {
        removeSession();
        return;
      }
      saveSession(next);
      setSession(next);
      if (new URLSearchParams(window.location.search).get("view") === "review" &&
          (next.user.role === "admin" || next.user.role === "security")) {
        setScreen("admin");
        window.history.replaceState({}, "", window.location.pathname);
      }
      setEntry("app");
    }).catch(issue => {
      if (!controller.signal.aborted && issue instanceof ApiRequestError && issue.status === 401) removeSession();
    });
    return () => controller.abort();
  }, [session, connectionRevision, sessionChange]);

  const staffRemaining = session?.user.staffRemainingMs;
  useEffect(() => {
    if (staffRemaining === undefined) return;
    function leaveWorkspace() {
      setSession(null);
      setScreen(current => current === "admin" ? "profile" : current);
      setSessionChange(value => value + 1);
    }
    const timer = window.setTimeout(leaveWorkspace, staffRemaining + 500);
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(staffLockChannel) : null;
    channel?.addEventListener("message", leaveWorkspace);
    return () => {
      window.clearTimeout(timer);
      channel?.close();
    };
  }, [staffRemaining]);

  useEffect(() => {
    if (!apiConfigured) return;
    function syncAccount(event: StorageEvent) {
      if (event.key !== sessionStorageKey || readSessionHint() === accountId) return;
      setSession(null);
      setProfileResult(undefined);
      setCaseAttention(undefined);
      setMatches([]);
      setLinkedMatch(null);
      setActiveMatchId(null);
      setAuthReason(null);
      setScreen("reports");
      setSessionChange(value => value + 1);
    }
    window.addEventListener("storage", syncAccount);
    return () => window.removeEventListener("storage", syncAccount);
  }, [accountId]);

  useEffect(() => {
    const expire = () => {
      removeSession();
      setSession(null);
      setMatches([]);
      setActiveMatchId(null);
      setLinkedMatch(null);
      if (session) {
        setScreen("profile");
        showToast("Your session expired. Sign in to continue.");
      }
    };
    window.addEventListener(sessionExpiredEvent, expire);
    return () => window.removeEventListener(sessionExpiredEvent, expire);
  }, [session, showToast]);

  useEffect(() => {
    const controller = new AbortController();
    let quickReturn = false;
    try {
      quickReturn = Boolean(window.localStorage.getItem(ONBOARDING_KEY)) || Boolean(window.location.search);
    } catch {
      quickReturn = false;
    }
    const timer = window.setTimeout(() => {
      const oauthResult = new URLSearchParams(window.location.search);
      const station = oauthResult.get("station");
      if (station && /^[a-z0-9-]{1,50}$/.test(station) && !oauthResult.has("oauth")) {
        pendingLink.current = controller;
        setEntry("app");
        void getReportingStation(station, controller.signal).then(place => {
          if (controller.signal.aborted) return;
          setCreatePrefill({ type: "found", skipTypeStep: true, location: place.name, stationId: place.id });
          setScreen("create");
          window.history.replaceState({}, "", window.location.pathname);
        }).catch(issue => {
          if (!controller.signal.aborted) showToast(issue instanceof Error ? issue.message : "Could not open the reporting station.");
        });
        return;
      }
      if (oauthResult.get("post") === "found" && !oauthResult.has("oauth")) {
        setCreatePrefill({ type: "found", skipTypeStep: true });
        setScreen("create");
        setEntry("app");
        window.history.replaceState({}, "", window.location.pathname);
        return;
      }
      if (oauthResult.get("view") === "alerts") setScreen("notifications");
      if (oauthResult.get("view") === "profile") {
        setEntry("app");
        setScreen("profile");
      }
      const sharedProfile = oauthResult.get("profile");
      if (sharedProfile && /^[a-f\d]{24}$/i.test(sharedProfile) && !oauthResult.has("oauth")) {
        setForumProfileId(sharedProfile.toLowerCase());
        setScreen("forum");
        setEntry("app");
        return;
      }
      const sharedReport = oauthResult.get("report");
      if (sharedReport && /^[a-f\d]{24}$/i.test(sharedReport) && !oauthResult.has("oauth")) {
        pendingLink.current = controller;
        setEntry("app");
        void getPublicReport(sharedReport, controller.signal).then(item => {
          if (controller.signal.aborted) return;
          setSelectedReport(mapApiReport(item)); setDetailOrigin("reports"); setScreen("detail");
        }).catch(issue => {
          if (controller.signal.aborted) return;
          showToast(issue instanceof ApiRequestError && issue.status === 404
            ? "This report is no longer available."
            : "The shared report could not be loaded. Reopen its link after reconnecting.");
        });
        return;
      }
      const oauthMode = oauthResult.get("oauth");
      const oauthProviderError = oauthResult.get("error_description") || oauthResult.get("error");
      const oauthSuccess = oauthResult.get("oauth") === "success";
      const oauthError = oauthResult.get("oauthError");
      function resumeLostReport(accountId?: string) {
        try {
          if (!sessionStorage.getItem("campusfind.resume-lost-report")) return;
          sessionStorage.removeItem("campusfind.resume-lost-report");
          const { draft, restored } = restoreReportDraft("guest", "lost");
          if (!restored) return;
          if (accountId) {
            saveReportDraft(accountId, draft);
            clearReportDraft("guest", "lost", draft.submissionId);
          }
          setCreatePrefill({ type: "lost", skipTypeStep: true });
          setScreen("create");
        } catch { /* Sign-in still works when tab storage is unavailable. */ }
      }
      if (oauthMode === "supabase-google" || oauthMode === "supabase-google-link") {
        window.history.replaceState({}, "", window.location.pathname);
        setEntry("app");
        setAuthReason("account");
        showToast("Sign in with your school email to continue.");
        return;
      }
      if (oauthProviderError) {
        resumeLostReport();
        window.history.replaceState({}, "", window.location.pathname);
        setEntry("app");
        showToast("Sign-in could not be completed. Please try again.");
      } else if (oauthSuccess) {
        window.history.replaceState({}, "", window.location.pathname);
        setEntry("app");
        void getCurrentSession(controller.signal).then((nextSession) => {
          saveSession(nextSession);
          resumeLostReport(nextSession.user.id);
          setSession(nextSession);
          setEntry("app");
        }).catch(() => {
          if (controller.signal.aborted) return;
          resumeLostReport();
          showToast("The provider sign-in could not be completed.");
          setSession(null);
          setEntry("app");
        });
      } else {
        let tourSeen = false;
        try { tourSeen = Boolean(window.localStorage.getItem(ONBOARDING_KEY)); } catch { /* The user can still complete the tour. */ }
        const returning = tourSeen || Boolean(readSessionHint());
        setEntry(current => returning || current === "app" ? "app" : "welcome");
        if (oauthError) resumeLostReport();
        if (oauthError === "account_not_found") showToast("Create and verify your school email account before linking Apple.");
        if (oauthError === "account_restricted") showToast("Sign in with your campus password to view the decision or appeal.");
        if (oauthError || oauthResult.get("view") === "alerts") window.history.replaceState({}, "", window.location.pathname);
      }
    }, quickReturn ? 180 : 750);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [showToast]);

  useEffect(() => {
    const activeSession = session;
    if (!apiConfigured || !activeSession || activeSession.token === "campusfind-demo-session") return;
    const sessionToken = activeSession.token;
    const controller = new AbortController();
    let active = true;
    let refreshing = false;
    async function refreshAccountData() {
      if (refreshing) return;
      refreshing = true;
      try {
        const items = await listMyMatches(sessionToken, controller.signal);
        if (!active) return;
        setMatches(items);
        setActiveMatchId((current) => current ?? items[0]?._id ?? null);
      } catch {
        // Keep the current suggestions until the next refresh.
      } finally {
        refreshing = false;
      }
    }
    void refreshAccountData();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshAccountData();
    }, 15_000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [session, connectionRevision, reportListVersion]);

  const demoMode = demoEnabled;
  const activeMatch = matches.find((match) => match._id === activeMatchId)
    ?? (linkedMatch?._id === activeMatchId ? linkedMatch : null)
    ?? matches[0] ?? null;
  const lostReport = activeMatch
    ? mapApiReport(activeMatch.lostReport)
    : demoMode ? reports.find((item) => item.id === featuredMatch.lostReportId) : undefined;
  const foundReport = activeMatch
    ? mapApiReport(activeMatch.foundReport)
    : demoMode ? reports.find((item) => item.id === featuredMatch.foundReportId) : undefined;
  const matchFactors = activeMatch?.factors ?? featuredMatch.factors;
  const hasMatch = Boolean(lostReport && foundReport);
  const canClaim = demoMode || Boolean(session && activeMatch && reportOwnerId(activeMatch.lostReport) === session.user.id);

  function navigate(next: Screen, restoreScroll?: number) {
    pendingLink.current?.abort();
    pendingLink.current = undefined;
    setAlertsPanel(false);
    if (next !== "match" && next !== "claim" && next !== "handover" && next !== "chat") {
      setRecoveryFromCases(false);
      setLinkedMatch(null);
    }
    if (next !== "forum") {
      setDiscussions(false);
      setForumThreadId(null);
      setForumProfileId(null);
    }
    if (window.location.search.includes("report=") || (next !== "forum" && window.location.search.includes("profile="))) {
      const url = new URL(window.location.href); url.searchParams.delete("report");
      if (next !== "forum") url.searchParams.delete("profile");
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    }
    setScreen(next === "home" ? "reports" : next);
    window.setTimeout(() => scrollRef.current?.scrollTo({
      top: restoreScroll ?? 0,
      behavior: "instant",
    }), 0);
  }

  function openBrowse(query = "", category: ItemCategory | "All" = "All", type: ReportType | "all" = "all", landmark = "") {
    setBrowseType(type);
    setBrowseSearch(query.trim());
    setBrowseCategory(category);
    setBrowseLandmark(landmark);
    setBrowseViewKey((value) => value + 1);
    navigate("reports");
  }

  function openSavedSearches(origin: "reports" | "notifications", draft?: ReportWatchInput) {
    setWatchOrigin(origin);
    setWatchDraft(draft);
    requireAccount("saved-searches", "account");
  }

  function openProfileEditor(origin: typeof profileEditorOrigin) {
    setProfileEditorOrigin(origin);
    navigate("edit-profile");
  }

  function retryProfile() {
    setProfileResult(undefined);
    setProfileAttempt(attempt => attempt + 1);
  }

  function startCreateReport(prefill: CreatePrefill | null = null, forClaim = false) {
    setPostingForClaim(forClaim);
    setCreatePrefill(prefill);
    navigate("create");
  }

  const checkOwnReports = useCallback(async (category: ItemCategory, title: string) => {
    if (!accountId || accountToken === undefined || accountToken === "campusfind-demo-session") return [];
    const words = (name: string) => new Set(name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
    const target = words(title);
    const results: ItemReport[] = [];
    let page = 1;
    while (results.length < 3) {
      const response = await listMyReports(accountToken, { category, type: "lost", active: true, page, limit: 50 });
      for (const candidate of response.data) {
        const tokens = words(candidate.title);
        const overlap = [...target].filter(word => tokens.has(word)).length;
        if (overlap && overlap / new Set([...target, ...tokens]).size >= 0.5) results.push(mapApiReport(candidate));
      }
      if (page * response.meta.limit >= response.meta.total || page >= 500) break;
      page++;
    }
    return results.slice(0, 3);
  }, [accountId, accountToken]);

  function finishOnboarding() {
    setScreen("reports");
    if (!session) { setProtectedDestination("reports"); setAuthReason("account"); }
    try { window.localStorage.setItem(ONBOARDING_KEY, "seen"); } catch { /* Continue in this tab when storage is unavailable. */ }
    setEntry("app");
  }

  function requireAccount(destination: Screen, reason: AuthReason) {
    if (session) {
      navigate(destination);
      return;
    }
    setProtectedDestination(destination);
    setAuthReason(reason);
  }

  async function completeAuthentication(nextSession: ApiSession) {
    saveSession(nextSession);
    setSession(nextSession);
    setAuthReason(null);
    navigate(protectedDestination);
    showToast(`Welcome, ${nextSession.user.fullName.split(" ")[0]}`);
  }

  function closeAuthSheet() {
    setAuthReason(null);
  }

  function clearAccountState() {
    if (session) clearReportDraft(session.user.id);
    removeSession();
    setSession(null);
    setDestination(undefined);
    setProfileResult(undefined);
    setCaseAttention(undefined);
    notifications.reset();
    setMatches([]);
    setActiveMatchId(null);
  }

  async function signOut(allDevices = false) {
    if (session && session.token !== "campusfind-demo-session") {
      try { await logout(session.token, allDevices); }
      catch (issue) { showToast(issue instanceof Error ? issue.message : "Sign-out could not be confirmed."); return; }
    }
    clearAccountState();
    navigate("home");
    showToast(allDevices ? "Signed out on all devices" : "You are browsing as a guest");
  }

  function updateMyProfile(accountId: string, data: ProfileDetails) {
    const current = session;
    if (current?.user.id !== accountId) return;
    setProfileResult({ accountId, data });
    if (current.user.fullName !== data.fullName) {
      const updated = { ...current, user: { ...current.user, fullName: data.fullName } };
      saveSession(updated);
      setSession(updated);
    }
  }

  function finishPasswordChange(accountId: string) {
    if (session?.user.id !== accountId) return;
    clearAccountState();
    navigate("profile");
    setProtectedDestination("profile");
    setAuthReason("account");
    showToast("Password updated. Sign in with your new password.");
  }

  function openReport(report: ItemReport) {
    setDetailOrigin(screen === "my-reports" ? "my-reports" : "reports");
    detailReturnScroll.current = screen === "detail"
      ? scrollRef.current?.querySelector(".discover-pane")?.scrollTop ?? detailReturnScroll.current
      : scrollRef.current?.scrollTop ?? 0;
    detailTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedReport(report);
    navigate("detail");
    requestAnimationFrame(() => { const pane = scrollRef.current?.querySelector(".discover-pane"); if (pane) pane.scrollTop = detailReturnScroll.current; });
  }

  function backFromDetail() {
    navigate(detailOrigin, detailReturnScroll.current);
    const trigger = detailTrigger.current;
    detailTrigger.current = null;
    window.setTimeout(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    }, 0);
  }

  function openCases() {
    setCaseReportId(undefined);
    setCasesOrigin(screen === "profile" ? "profile" : "home");
    navigate("cases");
  }

  function openCase(item: RecoveryCase) {
    setRecoveryFromCases(true);
    if (item.action === "handover" && item.handover) {
      openHandoverNotification("/handovers/" + item.handover.id);
    } else if (item.action === "claim" && item.claim?.id) {
      openClaimNotification("/claims/" + item.claim.id);
    } else {
      openMatch("/matches/" + item.id);
    }
  }

  function openAlertSettings() {
    setAlertSettingsOrigin(screen === "settings" ? "settings" : "notifications");
    requireAccount("alert-settings", "account");
  }

  function editReport(id: string) {
    setEditingReportId(id);
    navigate("edit-report");
  }

  function reportSaved(report: ApiReport) {
    const item = mapApiReport(report);
    setReports((current) => current.map((value) => value.id === item.id ? item : value));
    setSelectedReport((current) => current?.id === item.id ? item : current);
    setReportListVersion((version) => version + 1);
    setEditingReportId(null);
    navigate("my-reports");
    showToast("Changes saved. Checking for possible matches.");
  }

  function openClaimMatch(report: ItemReport) {
    setClaimFromBrowse(false);
    const candidate = session
      ? matches.find((match) =>
        match.foundReport._id === report.id && reportOwnerId(match.lostReport) === session.user.id,
      )
      : undefined;
    if (candidate) {
      setActiveMatchId(candidate._id);
      navigate("match");
      return;
    }
    if (demoMode && report.id === "found-wallet-01") {
      if (!session) {
        requireAccount("match", "claim");
        return;
      }
      setActiveMatchId(null);
      navigate("match");
      return;
    }
    if (!demoMode && report.type === "found") {
      setClaimTarget(report);
      requireAccount("claim-start", "claim");
      return;
    }
    const counterType: ReportType = report.type === "found" ? "lost" : "found";
    startCreateReport({
      type: counterType,
      category: report.category,
      location: counterType === "lost" ? report.location : undefined,
      openCamera: counterType === "found",
      attributes: report.attributes,
      skipTypeStep: true,
    });
    showToast(
      report.type === "found"
        ? "Post a matching lost report so CampusFind can pair and verify your claim."
        : "Post this found item so CampusFind can alert the owner.",
    );
  }

  async function handleDismissMatch(matchId: string, reason?: MatchFeedbackReason) {
    if (!session || demoMode) {
      setActiveMatchId(null);
      setLinkedMatch(null);
      navigate(recoveryFromCases ? "cases" : "home");
      showToast("Match dismissed");
      return;
    }
    setDismissBusy(true);
    try {
      await dismissMatch(session.token, matchId, reason);
      setMatches((current) => current.filter((item) => item._id !== matchId));
      setLinkedMatch((current) => current?._id === matchId ? null : current);
      setActiveMatchId((current) => current === matchId ? null : current);
      void getCaseAttention(session.token).then((needed) => setCaseAttention({ accountId: session.user.id, needed })).catch(() => undefined);
      showToast("Suggested match dismissed");
      navigate(recoveryFromCases ? "cases" : "home");
    } catch (issue) {
      showToast(issue instanceof Error ? issue.message : "Could not dismiss this match right now.");
    } finally {
      setDismissBusy(false);
    }
  }

  function openMatch(actionPath?: string) {
    const requestedId = actionPath?.split("/").filter(Boolean).at(-1);
    const cached = matches.find((match) => match._id === requestedId);
    if (requestedId && session && !demoMode && !cached) {
      void getMatch(session.token, requestedId).then((match) => {
        setLinkedMatch(match);
        setActiveMatchId(match._id);
        navigate("match");
      }).catch(() => showToast("This match could not be loaded. Please refresh and try again."));
      return;
    }
    setLinkedMatch(cached ?? null);
    setActiveMatchId(cached?._id ?? matches[0]?._id ?? null);
    navigate("match");
  }

  function openClaimNotification(actionPath?: string) {
    if(actionPath?.startsWith("/cases/report/")){
      setCaseReportId(actionPath.split("/").at(-1));setCasesOrigin("notifications");navigate("cases");return;
    }
    if (!session || demoMode) {
      openMatch();
      return;
    }
    const claimId = actionPath?.split("/").filter(Boolean).at(-1);
    if (!claimId) {
      showToast("This claim link is not available.");
      return;
    }
    void getMyClaim(session.token, claimId).then(async (claim) => {
      const matchId = typeof claim?.match === "string" ? claim.match : claim?.match?._id;
      if (!matchId) {
        showToast("We could not find the claim linked to this alert.");
        return;
      }
      const match = await getMatch(session.token, matchId);
      setLinkedMatch(match);
      setActiveMatchId(matchId);
      navigate("claim");
    }).catch(() => showToast("Your claim could not be loaded. Please try again."));
  }

  function openHandoverNotification(actionPath?: string, fromChat = false) {
    const handoverId = actionPath?.split("/").filter(Boolean).at(-1);
    if (!handoverId) {
      showToast("This handover link is not available.");
      return;
    }
    setActiveHandoverId(handoverId);
    setHandoverFromChat(fromChat);
    navigate("handover");
  }

  async function beginAppleSignIn(link = false) {
    if (!appleSignInEnabled) {
      showToast("Apple sign-in is not available yet.");
      return;
    }
    try {
      const url = link
        ? await startOAuthLink(session?.token || "", "apple")
        : await startOAuth("apple");
      if (screen === "create" && !session && !link) {
        try { sessionStorage.setItem("campusfind.resume-lost-report", "1"); } catch { /* Optional tab storage. */ }
      }
      window.location.assign(url);
    } catch (issue) {
      showToast(issue instanceof Error ? issue.message : "Could not start Apple sign-in.");
    }
  }

  function openChat(matchId = activeMatch?._id, origin: typeof chatOrigin = "match") {
    if (!matchId) {
      showToast("Open a suggested match before starting a chat.");
      return;
    }
    setChatMatchId(matchId);
    setChatOrigin(origin);
    navigate("chat");
  }

  function openChatNotification(actionPath?: string) {
    const matchId = actionPath?.split("/").filter(Boolean).at(-1);
    if (!matchId) {
      showToast("This conversation link is not available.");
      return;
    }
    openChat(matchId, "notifications");
  }

  function openForumNotification(actionPath?: string) {
    const groupId = actionPath?.match(/^\/study-groups\/([a-f\d]{24})$/i)?.[1];
    if (groupId) { openStudyGroups(false, groupId); return; }
    setForumProfileId(null);
    const threadId = actionPath?.split("/").filter(Boolean).at(-1) || null;
    setForumThreadId(threadId);
    navigate("forum");
  }

  function openStudyGroups(mine: boolean, id?: string) {
    setStudyGroupView({ mine, id, origin: screen });
    requireAccount("study-groups", "account");
  }

  async function addReport(report: ItemReport, happenedAt: string | null, privateDetails: string, photos: File[], consentImageAnalysis: boolean, submissionId: string, onProgress?: (message: string) => void, belongingId?: string): Promise<void | false> {
    if (!session) {
      requireAccount("create", "post");
      return false;
    }
    let message = "Your report is live";
    let publishedReport: ItemReport | null = null;
    if (apiConfigured && session && session.token !== "campusfind-demo-session") {
      const uploadedKeys: string[] = [];
      let sentForPublication = false;
      try {
        for (const photo of photos) {
          onProgress?.("Uploading photo " + (uploadedKeys.length + 1) + " of " + photos.length + "…");
          const uploadedPhoto = await uploadFile(session.token, photo, "report-media");
          uploadedKeys.push(uploadedPhoto.key);
        }
        onProgress?.("Publishing your report…");
        sentForPublication = true;
        const cleanAttributes = report.attributes
          ? {
            ...(report.attributes.colour?.trim() ? { colour: report.attributes.colour.trim() } : {}),
            ...(report.attributes.brand?.trim() ? { brand: report.attributes.brand.trim() } : {}),
            ...(report.attributes.model?.trim() ? { model: report.attributes.model.trim() } : {}),
          }
          : undefined;
        const hasAttributes = cleanAttributes && Object.keys(cleanAttributes).length > 0;
        const result = await publishReport(session.token, {
          submissionId,
          ...(belongingId && { belongingId }),
          type: report.type,
          title: report.title,
          category: report.category,
          publicDescription: report.description,
          ...(hasAttributes ? { attributes: cleanAttributes } : {}),
          ...(privateDetails.trim() ? { privateDetails: privateDetails.trim() } : {}),
          consentImageAnalysis,
          location: { label: report.location, latitude: report.latitude, longitude: report.longitude, unknown: report.locationUnknown, noticedAt: report.noticedAt },
          happenedAt,
          timeWindow: report.timeWindow,
          photoKinds: report.photoKinds,
          imageKeys: uploadedKeys,
        });
        publishedReport = mapApiReport(result.data);
        if (result.meta.replayed && uploadedKeys.length) {
          void Promise.allSettled(uploadedKeys.map((key) => releaseUpload(session.token, key, "report-media")));
        }
        message = result.meta.replayed ? "Your earlier submission was saved. Showing the published report." : result.meta.matchesCreated
          ? `${result.meta.matchesCreated} possible match found`
          : report.type === "lost" ? "Lost report published. Checking for matches." : "Found report published. Checking for matches.";
      } catch (issue) {
        // A lost response can leave a write in progress. The storage sweeper handles unconfirmed uploads.
        if (!sentForPublication) void Promise.allSettled(uploadedKeys.map((key) => releaseUpload(session.token, key, "report-media")));
        throw issue instanceof Error ? issue : new Error("The report could not be saved. Please try again.");
      }
      // reportListVersion triggers a cancellable refresh after the user sees success.
      setActiveMatchId(null);
    } else if (demoMode) {
      setReports((items) => [report, ...items]);
    } else {
      throw new Error("Sign in with your campus account to publish a report.");
    }
    notifications.addLocal({
      id: `notice-${Date.now()}`,
      title: "Your report is active",
      message: `We are comparing ${report.title.toLowerCase()} with campus reports.`,
      time: "Just now",
      kind: "system",
      read: false,
    });
    if (postingForClaim && claimTarget && report.type === "lost") {
      setPostingForClaim(false);
      setReportListVersion(version => version + 1);
      navigate("claim-start");
      showToast("Lost report published. Select it to continue your claim.");
      return;
    }
    setSelectedReport(publishedReport || report);
    setReportListVersion(version => version + 1);
    setDetailOrigin("my-reports");
    detailReturnScroll.current = 0;
    detailTrigger.current = null;
    showToast(message);
    navigate(report.type === "lost" ? "published" : "detail");
  }

  function replayOnboarding() {
    setSlide(0);
    setEntry("welcome");
  }

  if (entry === "splash") return <SplashScreen />;
  if (entry === "welcome") return <WelcomeScreen onNext={() => setEntry("onboarding")} />;
  if (entry === "onboarding") {
    return <OnboardingScreen slide={slide} setSlide={setSlide} onFinish={finishOnboarding} />;
  }

  const isStaff = session?.user.role === "admin" || session?.user.role === "security";
  const browseDetail = screen === "detail" && detailOrigin === "reports";
  const alertsContent = <AlertsView
              feed={notifications}
              session={session}
              showToast={showToast}
              onBack={() => alertsPanel ? setAlertsPanel(false) : navigate(topLevelScreens.includes(alertsOrigin) ? alertsOrigin : "home")}
              onSettings={openAlertSettings}
              onSavedSearches={() => openSavedSearches("notifications")}
              onFound={path => {
                const id = path?.match(/^\/reports\/([a-f\d]{24})$/i)?.[1];
                if (id) void getPublicReport(id).then(item => openReport(mapApiReport(item))).catch(() => showToast("This report is no longer available."));
              }}
              onMatch={openMatch}
              onDirect={(id,chat)=>startDirect({id,intent:chat?"chat":"track"})}
              onClaim={openClaimNotification}
              onHandover={openHandoverNotification}
              onChat={openChatNotification}
              onForum={openForumNotification}
              onSignIn={() => {
                setAlertsPanel(false);
                setProtectedDestination("notifications");
                setAuthReason("account");
              }}
            />;
  const showHeader = topLevelScreens.includes(screen) || browseDetail;

  return (
    <div className="phone-stage">
      <div className="mobile-app" data-accent={profile?.accent}>
        <CampusHeader desktopOnly={!showHeader}
            screen={browseDetail ? "reports" : screen}
            unread={notifications.unread}
            casesNeedAttention={caseAttention?.accountId === accountId && Boolean(caseAttention?.needed)}
            isStaff={isStaff}
            onNavigate={(target) => { if (target === "cases") { setCasesOrigin("home"); setCaseReportId(undefined); } navigate(target); }}
            onPost={() => startCreateReport(null)}
            onAlerts={() => {
              setAlertsOrigin(screen);
              notifications.setPage(1);
              if (window.matchMedia("(min-width: 760px)").matches) setAlertsPanel(true);
              else navigate("notifications");
            }}
          />
        {!authReason && <ConnectionStatus connection={connection} />}
        <div className="app-scroll" ref={scrollRef} data-browse-detail={browseDetail || undefined}>
          {(screen === "reports" || (screen==="direct" && caseOrigin==="detail" && detailOrigin==="reports") || (screen === "detail" && detailOrigin === "reports") || (screen === "saved-searches" && watchOrigin === "reports")) && (
            <div className="discover-pane" hidden={screen === "saved-searches" || screen==="direct"}><BrowseView key={browseViewKey} connectionRevision={connectionRevision} initialQuery={browseSearch} initialType={browseType} initialCategory={browseCategory} initialLandmark={browseLandmark} reports={reports} apiMode={apiConfigured} onOpen={openReport} activeReportId={browseDetail ? selectedReport?.id : undefined} onSavedSearches={apiConfigured ? draft => openSavedSearches("reports", draft) : undefined} onActivity={() => { setCaseReportId(undefined); navigate("cases"); }} needsAttention={Boolean(session && caseAttention?.accountId === accountId && caseAttention?.needed)} onReportLost={(prefill) => startCreateReport({ ...prefill, type: "lost", skipTypeStep: true })} /></div>
          )}
          {screen === "saved-searches" && session && <SavedSearchesView key={session.user.id} session={session} initialDraft={watchDraft}
            onBack={() => navigate(watchOrigin)} onOpen={watch => openBrowse(watch.q, watch.category, watch.type, watch.landmark)} showToast={showToast} />}
          {screen === "forum" && (!session || discussions || forumThreadId || forumProfileId || demoMode) && <ForumView key={`${session?.user.id ?? "guest"}:${forumThreadId ?? ""}:${forumProfileId ?? ""}`} session={session} initialThreadId={forumThreadId} initialProfileId={forumProfileId} onSignIn={() => { setProtectedDestination("forum"); setAuthReason("account"); }}
            onRooms={() => {setDiscussions(false);setForumThreadId(null);setForumProfileId(null);requireAccount("chat-rooms", "account");}} onStudyGroups={() => openStudyGroups(false)} onOpenGroup={id => openStudyGroups(false, id)} showToast={showToast} />}
          {session && !demoMode && (screen==="chat-rooms" || (screen==="forum" && !discussions && !forumThreadId && !forumProfileId)) &&
            <CommunityInbox key={session.user.id} session={session} onDiscussions={()=>{setDiscussions(true);navigate("forum");}}
              onCase={id=>startDirect({id,intent:"track"})} showToast={showToast} />}
          {screen === "study-groups" && session && <StudyGroupsView key={`${session.user.id}:${studyGroupView.id ?? ""}:${studyGroupView.mine}`} token={session.token} mine={studyGroupView.mine} initialId={studyGroupView.id}
            onBack={() => navigate(studyGroupView.origin)} showToast={showToast} />}
          {screen === "study-tracker" && session && <StudyTrackerView token={session.token} accountId={session.user.id} onBack={() => navigate("profile")} showToast={showToast} />}
          {screen === "published" && selectedReport && (
            <main className="mobile-page create-page">
              <section className="lost-published">
                <CheckCircle2 size={36} aria-hidden="true" />
                <h1>Lost report published</h1>
                <p>Your report for <strong>{selectedReport.title}</strong> is active. You can check possible matches or add details in My reports.</p>
                <button type="button" className="primary-app-button" onClick={() => navigate("detail")}>View my report</button>
                <button type="button" className="secondary-app-button" onClick={() => navigate("my-reports")}>My reports</button>
              </section>
            </main>
          )}
          {screen === "detail" && selectedReport && (
            <DetailView key={selectedReport.id} token={demoMode ? undefined : session?.token}
              ownReport={detailOrigin === "my-reports" || Boolean(session && selectedReport.ownerId === session.user.id)}
              onManage={() => editReport(selectedReport.id)}
              report={selectedReport}
              hasDirectMatch={Boolean(session && matches.some((match) =>
                match.foundReport._id === selectedReport.id && reportOwnerId(match.lostReport) === session.user.id,
              )) || Boolean(demoMode && selectedReport.id === "found-wallet-01")}
              onBack={backFromDetail}
              onDirect={directEnabled && !demoMode ? (intent,id)=>startDirect({intent,id,report:selectedReport}) : undefined}
              onResponses={()=>{setCaseReportId(selectedReport.id);setCasesOrigin("my-reports");navigate("cases");}}
              onClaim={() => openClaimMatch(selectedReport)}
            />
          )}
          {screen === "match" && lostReport && foundReport && (
            <MatchView
              lost={lostReport}
              found={foundReport}
              factors={matchFactors}
              reasons={activeMatch?.reasons}
              imageCompared={activeMatch?.imageCompared}
              status={activeMatch?.status || "suggested"}
              canClaim={canClaim}
              dismissBusy={dismissBusy}
              onBack={() => navigate(recoveryFromCases ? "cases" : "home")}
              onClaim={() => { setClaimFromBrowse(false); requireAccount("claim", "claim"); }}
              onChat={() => openChat(activeMatch?._id)}
              onDismiss={activeMatch ? reason => void handleDismissMatch(activeMatch._id, reason) : undefined}
            />
          )}
          {screen === "match" && !hasMatch && <NoMatchView onBack={() => navigate(recoveryFromCases ? "cases" : "home")} />}
          {screen === "create" && (
            <CreateView
              accountId={session?.user.id ?? "guest"}
              publishLabel={session ? undefined : "Sign in to publish"}
              onCheckDuplicates={session && !demoMode ? checkOwnReports : undefined}
              onEditExisting={editReport}
              waiting={connection.waiting && !demoMode}
              onBrowseSimilar={type => openBrowse("", "All", type)}
              prefill={createPrefill}
              onBack={() => {
                if (postingForClaim) { setPostingForClaim(false); navigate("claim-start"); }
                else navigate("home");
              }}
              onPublish={addReport}
            />
          )}
          {screen==="direct" && destination && session && <DirectView key={session.user.id+":"+ (destination.id??destination.report?.id)}
            session={session} destination={destination} changed={notifications.reload} onBack={()=>navigate(caseOrigin)} showToast={showToast} />}
          {screen === "claim-start" && session && claimTarget && <ClaimStartView key={claimTarget.id} session={session} report={claimTarget}
            onReady={match => { setLinkedMatch(match); setActiveMatchId(match._id); setClaimFromBrowse(true); navigate("claim"); }}
            onNew={() => startCreateReport({ type: "lost", category: claimTarget.category, skipTypeStep: true }, true)}
            onBack={() => navigate("detail")} />}
          {screen === "claim" && foundReport && (
            <ClaimView
              matchId={activeMatch?._id || featuredMatch.id}
              report={foundReport}
              session={session}
              demoMode={demoMode}
              onBack={() => navigate(recoveryFromCases ? "cases" : claimFromBrowse ? "claim-start" : "match")}
              onDone={openCases}
              showToast={showToast}
            />
          )}
          {screen === "handover" && <HandoverView session={session} handoverId={activeHandoverId} showToast={showToast} onBack={() => navigate(handoverFromChat ? "chat" : recoveryFromCases ? "cases" : "notifications")} />}
          {screen === "chat" && <ChatView key={chatMatchId || activeMatch?._id} session={session} matchId={chatMatchId || activeMatch?._id || null}
            showToast={showToast} onBack={() => navigate(chatOrigin)} onPickup={id => openHandoverNotification("/handovers/" + id, true)} />}
          {screen === "notifications" && alertsContent}
          {alertsPanel && <dialog className="alert-popover" ref={alertsDialog} aria-label="Campus alerts" onClose={() => setAlertsPanel(false)} onClick={event => {
            if (event.target === event.currentTarget) {
              const box = event.currentTarget.getBoundingClientRect();
              if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) setAlertsPanel(false);
            }
          }}>{alertsContent}</dialog>}
          {screen === "profile" && (
            <ProfileView
              key={session?.user.id || "guest"}
              session={session}
              profile={profile}
              profileError={profileResult?.accountId === accountId ? profileResult?.error || "" : ""}
              onRetry={retryProfile}
              onSignIn={() => {
                setProtectedDestination("profile");
                setAuthReason("account");
              }}
              onBrowse={() => openBrowse()}
              onSettings={() => navigate("settings")}
              onBelongings={session?.user.features?.belongings ? () => navigate("belongings") : undefined}
              onEdit={() => openProfileEditor("profile")}
              onCampusCard={() => navigate("campus-card")}
              onReplay={replayOnboarding}
              onAdmin={() => navigate("admin")}
              onMyReports={() => navigate("my-reports")}
              onCases={openCases}
              onStudyTracker={() => navigate("study-tracker")}
              onRecoveryAction={action => {
                setClaimFromBrowse(false);
                setRecoveryFromCases(true);
                setCasesOrigin("profile");
                if (action.kind === "evidence") openClaimNotification(`/claims/${action.id}`);
                else if (action.kind === "handover") openHandoverNotification(`/handovers/${action.id}`);
                else openMatch(`/matches/${action.id}`);
              }}
            />
          )}
          {screen === "belongings" && session?.user.features?.belongings && <BelongingsView
            key={session.user.id} session={session} onBack={() => navigate("profile")}
            onLost={prefill => startCreateReport(prefill)} />}
          {screen === "campus-card" && session?.user.verified && <CampusCardView key={session.user.id} user={session.user} profile={profile}
            profileError={profileResult?.accountId === accountId ? profileResult?.error || "" : ""}
            onEdit={() => openProfileEditor("campus-card")} onRetry={retryProfile}
            onBack={() => navigate("profile")} />}
          {screen === "edit-profile" && session && profile && <ProfileEditor key={session.user.id} session={session} profile={profile}
            onBack={() => navigate(profileEditorOrigin)} onSaved={(updated) => {
              updateMyProfile(session.user.id, updated);
              navigate(profileEditorOrigin);
              showToast("Profile saved.");
            }} />}
          {(screen === "my-reports" || screen === "edit-report" || (screen === "detail" && detailOrigin === "my-reports")) && (
            <div hidden={screen !== "my-reports"}><MyReportsView session={session} refreshKey={reportListVersion} onBack={() => navigate("profile")} onOpen={openReport} onEdit={editReport}
              onMatches={id => { setCaseReportId(id); setCasesOrigin("my-reports"); navigate("cases"); }}
              onRemovedFromFeed={id => {
                setReports(items => items.filter(item => item.id !== id));
                setMatches(items => items.filter(match => match.lostReport._id !== id && match.foundReport._id !== id));
              }} showToast={showToast} /></div>
          )}
          {screen === "edit-report" && editingReportId && session && <ReportEditView key={editingReportId} id={editingReportId} session={session} onSaved={reportSaved} onBack={() => { setEditingReportId(null); navigate("my-reports"); }} />}
          {screen === "cases" && <RecoveryCasesView onDirect={id=>startDirect({id,intent:"track"})} key={caseReportId ?? "all"} reportId={caseReportId} onReports={() => navigate("my-reports")} onHandover={id => { setRecoveryFromCases(true); openHandoverNotification("/handovers/" + id); }} session={session} onBack={() => navigate(casesOrigin)} onOpen={openCase} onStudyGroups={() => openStudyGroups(true)} onSignIn={() => requireAccount("cases", "account")} onBrowse={() => openBrowse()} />}
          {screen === "alert-settings" && session && <AlertSettingsView session={session} onBack={() => navigate(alertSettingsOrigin)} />}
          {screen === "settings" && session && <AccountSettingsView session={session} profile={profile} onBack={() => navigate("profile")}
            onManageProfile={() => openProfileEditor("settings")}
            onSaved={(updated) => updateMyProfile(session.user.id, updated)} onAlerts={openAlertSettings} onPasswordChanged={finishPasswordChange}
            onReplay={replayOnboarding} onSignOut={signOut} onLinkApple={() => void beginAppleSignIn(true)} />}
          {screen === "admin" && <AdminView session={session} showToast={showToast} onBack={() => navigate("profile")} />}
        </div>

        {authReason && (
          <AuthSheet
            connection={connection}
            reason={authReason}
            onClose={closeAuthSheet}
            onAuthenticated={completeAuthentication}
            onAppleSignIn={() => beginAppleSignIn()}
            onResetRequest={requestPasswordReset}
            onResetPassword={resetPassword}
            onResendVerification={resendEmailVerification}
            onVerifyEmail={async (input) => {
              const verified = await verifyEmail(input);
              await completeAuthentication(verified);
            }}
          />
        )}

        <div className={toast && !["create","direct","detail","chat","forum"].includes(screen) ? "app-toast" : "sr-only"} role="status">
          {toast && <><CheckCircle2 size={17} aria-hidden="true" />{toast.message}</>}
        </div>
      </div>
    </div>
  );
}
