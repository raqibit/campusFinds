import { campusName, campusShortName } from "@/lib/campus";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Bookmark,
  Clock3,
  LockKeyhole,
  MapPin,
  MessageSquare,
  PackageCheck,
  PackageOpen,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { ReportReviewForm } from "./report-moderation";
import { ReportMap } from "./report-map";
import { campusLandmarks, findCampusLandmark } from "@/server/src/config/campus-landmarks";
import { getReportOwnership, searchReports, type ApiSession, type ReportWatchInput } from "@/lib/api";
import type { CreatePrefill, ItemCategory, ItemReport, ReportType } from "@/lib/types";
import { categories, LocationMapPreview, ReportImage, ReportKind, ReportStatusBadge } from "@/components/report-ui";
import { displayReportLocation, mapApiReport } from "@/lib/report-mapping";

export function HomeView({
  session,
  reports,
  reportsLoading,
  reportsError,
  onRetryReports,
  lostReport,
  foundReport,
  matchScore,
  hasMatch,
  matchesLoading,
  matchesError,
  onOpenReport,
  onBrowse,
  onMatch,
  onCases,
  onNewForumPost,
  onReport,
}: {
  session: ApiSession | null;
  reports: ItemReport[];
  reportsLoading: boolean;
  reportsError: string;
  onRetryReports: () => void;
  lostReport: ItemReport;
  foundReport: ItemReport;
  matchScore: number;
  hasMatch: boolean;
  matchesLoading: boolean;
  matchesError: string;
  onOpenReport: (report: ItemReport) => void;
  onBrowse: (query?: string, category?: ItemCategory | "All") => void;
  onMatch: () => void;
  onCases: () => void;
  onNewForumPost: () => void;
  onReport: (type: ReportType) => void;
}) {
  const [query, setQuery] = useState("");
  const [recentTab, setRecentTab] = useState<"found" | "lost" | "all">("found");

  const recentItems = useMemo(() => {
    const base = recentTab === "all" ? reports : reports.filter((report) => report.type === recentTab);
    return base.slice(0, 6);
  }, [recentTab, reports]);

  return (
    <main className="mobile-page home-page">
      <section className="home-intro">
        <div className="home-intro-content">
          <span className="home-intro-eyebrow">University of Ibadan · Verified Campus Recovery</span>
          <h1>Peer-to-Peer <em>Lost &amp; Found</em></h1>
          <p>Find, report, and safely return misplaced items across Kenneth Dike Library, halls, and UI faculties.</p>
          <form className="home-search" role="search" onSubmit={(event) => { event.preventDefault(); onBrowse(query); }}>
            <Search size={19} aria-hidden="true" />
            <label className="sr-only" htmlFor="home-search-input">Search campus reports</label>
            <input
              id="home-search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="ID card, wallet, AirPods, KDL..."
            />
            {query && (
              <button type="button" className="home-search-clear" aria-label="Clear search" onClick={() => setQuery("")}>
                <X size={15} />
              </button>
            )}
            <button type="submit" className="home-search-submit" aria-label="Search reports">
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          </form>
          <button type="button" className="home-search-all" onClick={() => onBrowse()}>
            Browse all campus items <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </section>

      <section className="quick-actions" aria-label="Create an item report">
        <button type="button" className="lost-action" onClick={() => onReport("lost")}>
          <span><PackageOpen size={21} aria-hidden="true" /></span>
          <div className="quick-actions-copy">
            <b>Report lost item</b>
            <small>Alert UI finders &amp; match clues</small>
          </div>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        <button type="button" className="found-action" onClick={() => onReport("found")}>
          <span><PackageCheck size={21} aria-hidden="true" /></span>
          <div className="quick-actions-copy">
            <b>Report found item</b>
            <small>Keep 1 private clue to verify owner</small>
          </div>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </section>

      <section className="home-category-strip" aria-label="Quick browse by category">
        {categories.filter((item) => item.label !== "All").map(({ label, icon: Icon }) => (
          <button
            key={label}
            type="button"
            className="home-category-pill"
            onClick={() => onBrowse("", label)}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </section>

      <section className="mobile-section">
        <div className="section-title">
          <h2>Recent campus reports</h2>
          <div className="home-feed-controls">
            <div className="home-feed-tabs" role="group" aria-label="Filter recent reports">
              {(["found", "lost", "all"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={recentTab === tab}
                  onClick={() => setRecentTab(tab)}
                >
                  {tab === "found" ? "Found" : tab === "lost" ? "Lost" : "All"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div aria-busy={reportsLoading}>
          {reportsLoading && !recentItems.length && (
            <p className="workflow-note" role="status">Loading recent UI campus reports…</p>
          )}
          {!reportsLoading && reportsError && (
            <div className="reports-retry">
              <p className="workflow-note" role="status">
                {recentItems.length ? "Showing the last reports loaded." : "Recent reports couldn’t load."}
              </p>
              <button type="button" className="secondary-app-button" onClick={onRetryReports}>Retry reports</button>
            </div>
          )}
          {!reportsLoading && !reportsError && recentItems.length === 0 ? (
            <div className="recent-items-empty">
              <PackageCheck size={22} aria-hidden="true" />
              <p>No {recentTab === "all" ? "" : `${recentTab} `}items reported yet.</p>
            </div>
          ) : (
            <div className="recent-grid">
              {recentItems.map((report) => (
                <RecentReportCard key={report.id} report={report} onClick={() => onOpenReport(report)} />
              ))}
            </div>
          )}
        </div>
      </section>

      <aside className="home-sidebar">
        <section className="match-preview">
          <div className="match-preview-top">
            <h2>Possible matches</h2>
            {hasMatch && <strong>{matchScore}% match</strong>}
          </div>
          <p>
            {hasMatch
              ? `These reports may describe the same ${lostReport.category.toLowerCase()}.`
              : matchesLoading
                ? "Checking your reports for matches…"
                : matchesError
                  ? "Couldn’t load your matches."
                  : session
                    ? "No matches yet. We will alert you when a similar report arrives."
                    : "Sign in with your UI email to see automated matches for your reports."}
          </p>
          {hasMatch && (
            <div className="match-thumbnails">
              <ReportThumb report={lostReport} />
              <i />
              <ReportThumb report={foundReport} />
            </div>
          )}
          {hasMatch && (
            <button type="button" onClick={onMatch} disabled={matchesLoading}>
              Review match <ArrowRight size={16} />
            </button>
          )}
          <button type="button" className="home-cases-link" onClick={onCases}>
            View recovery cases <ArrowRight size={16} />
          </button>
        </section>

        <section className="home-forum-card">
          <span aria-hidden="true"><MessageSquare size={20} /></span>
          <div>
            <h2>Campus forum</h2>
            <p>Ask UI peers about spotted items or study tips.</p>
          </div>
          <button type="button" onClick={onNewForumPost}>New post <ArrowRight size={15} /></button>
        </section>

        <section className="home-handover-card" aria-label="Safe handover guidance">
          <h3><ShieldCheck size={17} aria-hidden="true" />Verified UI handover points</h3>
          <p>Keep exchanges safe by completing returns in daylight at a recognised UI desk or porters’ lodge.</p>
          <div className="home-handover-chips">
            <span>Senate Building</span>
            <span>Abadina Police Post</span>
            <span>SUB Desk</span>
            <span>Hall Porters’ Lodge</span>
          </div>
        </section>
      </aside>
    </main>
  );
}

function RecentReportCard({ report, onClick }: { report: ItemReport; onClick: () => void }) {
  return (
    <button className="recent-report-card" type="button" onClick={onClick}>
      <div className="recent-report-thumb">
        <ReportImage report={report} alt="" illustrate />
        <ReportKind report={report} />
        {!report.isSample && <ReportStatusBadge status={report.status} />}
      </div>
      <div className="recent-report-body">
        <strong>{report.title}</strong>
        <span className="recent-report-meta">
          <MapPin size={12} aria-hidden="true" />
          <span>{displayReportLocation(report)} · {report.date}</span>
        </span>
      </div>
    </button>
  );
}

function ReportThumb({ report }: { report: ItemReport }) {
  return <span className="report-thumb"><ReportImage report={report} /><small>{report.type}</small></span>;
}

export function BrowseView({
  connectionRevision,
  initialQuery,
  initialCategory = "All",
  initialType = "all",
  initialLandmark = "",
  reports,
  apiMode,
  onOpen,
  onReportLost,
  onActivity,
  onSavedSearches,
  needsAttention,
}: {
  connectionRevision: number;
  initialQuery: string;
  initialCategory?: ItemCategory | "All";
  initialType?: ReportType | "all";
  initialLandmark?: string;
  reports: ItemReport[];
  apiMode: boolean;
  onOpen: (report: ItemReport) => void;
  onReportLost: (prefill: Omit<CreatePrefill, "type">) => void;
  needsAttention: boolean;
  onActivity: () => void;
  onSavedSearches?: (draft?: ReportWatchInput) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<ItemCategory | "All">(initialCategory);
  const [type, setType] = useState<ReportType | "all">(initialType);
  const [filters, setFilters] = useState({ landmark: initialLandmark, status: "", from: "", until: "" });
  const [mapVisible, setMapVisible] = useState(false);
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [remoteReports, setRemoteReports] = useState<ItemReport[]>([]);
  const [remoteTotal, setRemoteTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(apiMode);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [searchRevision, setSearchRevision] = useState(0);
  const requestVersion = useRef(0);
  const lastQuery = useRef("");

  useEffect(() => {
    if (!apiMode) return;
    const version = ++requestVersion.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setLoadingMore(false);
      const queryKey = JSON.stringify([query, category, type, filters]);
      if (lastQuery.current !== queryKey) {
        setRemoteReports([]);
        setRemoteTotal(0);
        setPage(1);
        lastQuery.current = queryKey;
      }
      setError("");
      void searchReports({
        ...filters,
        q: query,
        type: type === "all" ? undefined : type,
        category: category === "All" ? undefined : category,
        page: 1,
        limit: 18,
        signal: controller.signal,
      })
        .then((result) => {
          if (version !== requestVersion.current) return;
          setRemoteReports(result.data.map(mapApiReport));
          setPage(1);
          setRemoteTotal(result.meta.total);
        })
        .catch((issue) => {
          if (issue instanceof DOMException && issue.name === "AbortError") return;
          if (version === requestVersion.current) setError(issue instanceof Error ? issue.message : "Reports could not be loaded.");
        })
        .finally(() => {
          if (version === requestVersion.current) setLoading(false);
        });
    }, query ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      requestVersion.current += 1;
    };
  }, [apiMode, category, query, type, filters, searchRevision, connectionRevision]);

  const filtered = useMemo(
    () =>
      apiMode
        ? remoteReports
        : reports.filter((report) => {
            const terms = `${report.title} ${displayReportLocation(report)} ${report.category} ${report.description}`.toLowerCase();
            const timestamp = Date.parse(report.happenedAt === undefined ? report.date : report.happenedAt ?? "");
            const date = Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : "";
            return (
              (!filters.from || date >= filters.from) &&
              (!filters.until || (date !== "" && date <= filters.until)) &&
              (!filters.status || report.status === filters.status) &&
              (!filters.landmark ||
                [report.location, report.noticedAt].some(place => place?.toLowerCase() ===
                  ((campusShortName === "UI" && findCampusLandmark(filters.landmark)?.name) || filters.landmark).toLowerCase())) &&
              (type === "all" || report.type === type) &&
              (category === "All" || report.category === category) &&
              terms.includes(query.toLowerCase())
            );
          }),
    [apiMode, category, query, remoteReports, reports, type, filters],
  );

  const selectedMapReport = useMemo(() => {
    if (!mapVisible) return null;
    if (selectedMapId) {
      const explicit = filtered.find((item) => item.id === selectedMapId);
      if (explicit) return explicit;
    }
    return filtered.find((item) => item.latitude != null && item.longitude != null) || null;
  }, [filtered, mapVisible, selectedMapId]);

  const activeChips: { label: string; clear: () => void }[] = [];
  if (query) activeChips.push({ label: `Search: "${query}"`, clear: () => setQuery("") });
  if (type !== "all") activeChips.push({ label: `Type: ${type}`, clear: () => setType("all") });
  if (category !== "All") activeChips.push({ label: category, clear: () => setCategory("All") });
  if (filters.landmark) activeChips.push({ label: filters.landmark, clear: () => setFilters((f) => ({ ...f, landmark: "" })) });
  if (filters.status) activeChips.push({ label: `Status: ${filters.status}`, clear: () => setFilters((f) => ({ ...f, status: "" })) });
  if (filters.from) activeChips.push({ label: `From ${filters.from}`, clear: () => setFilters((f) => ({ ...f, from: "" })) });
  if (filters.until) activeChips.push({ label: `Until ${filters.until}`, clear: () => setFilters((f) => ({ ...f, until: "" })) });

  async function loadMore() {
    if (loadingMore || loading) return;
    const version = requestVersion.current;
    setLoadingMore(true);
    setError("");
    try {
      const nextPage = page + 1;
      const result = await searchReports({
        ...filters,
        q: query,
        type: type === "all" ? undefined : type,
        category: category === "All" ? undefined : category,
        page: nextPage,
        limit: 18,
      });
      if (version !== requestVersion.current) return;
      setRemoteReports((items) => [...items, ...result.data.map(mapApiReport)]);
      setRemoteTotal(result.meta.total);
      setPage(nextPage);
    } catch (issue) {
      if (version === requestVersion.current) setError(issue instanceof Error ? issue.message : "More reports could not be loaded.");
    } finally {
      if (version === requestVersion.current) setLoadingMore(false);
    }
  }

  return (
    <main className="mobile-page browse-page">
      <header className="discover-title">
        <div className="discover-intro">
          <p>{campusName}</p>
          <h1>Find an item on campus</h1>
          <div className="browse-search">
            <Search size={18} />
            <input
              aria-label="Search item names, descriptions or campus locations"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search items or campus landmarks"
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
                <X size={15} />
              </button>
            )}
          </div>
        </div>
      </header>
      {needsAttention && <button type="button" className="activity-notice" onClick={onActivity}>Your recovery case needs attention <ArrowRight size={16} /></button>}
      <div className="discover-filters">
      <div className="type-tabs" aria-label="Filter by report type">
        {(["all", "found", "lost"] as const).map((item) => (
          <button
            type="button"
            key={item}
            className={type === item ? "active" : ""}
            aria-pressed={type === item}
            onClick={() => setType(item)}
          >
            {item === "all" ? "All reports" : item === "lost" ? "Lost by someone" : "Found by someone"}
          </button>
        ))}
      </div>

      <div className="category-strip" aria-label="Filter by category">
        {categories.map(({ label, icon: Icon }) => (
          <button
            type="button"
            key={label}
            className={category === label ? "active" : ""}
            aria-pressed={category === label}
            onClick={() => setCategory(label)}
          >
            <Icon size={16} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <details className="browse-filters">
        <summary>Filters {Object.values(filters).filter(Boolean).length || ""}</summary>
        <div className="mobile-form">
          <label>
            Landmark
            <input
              list="browse-landmarks"
              value={filters.landmark}
              placeholder="e.g. Kenneth Dike Library"
              onChange={(e) => setFilters({ ...filters, landmark: e.target.value })}
            />
          </label>
          <datalist id="browse-landmarks">
            {campusShortName === "UI" && campusLandmarks.map((place) => <option key={place.id} value={place.name} />)}
          </datalist>
          <div>
            <label htmlFor="browse-status">Status</label>
            <select
              id="browse-status"
              value={filters.status}
              onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            >
              <option value="">Any status</option>
              {["open", "matched", "claimed", "returned"].map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </div>
          <label>
            From
            <input type="date" max={filters.until} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
          </label>
          <label>
            Through
            <input type="date" min={filters.from} value={filters.until} onChange={(e) => setFilters({ ...filters, until: e.target.value })} />
          </label>
          <button
            type="button"
            className="secondary-app-button"
            onClick={() => setFilters({ landmark: "", status: "", from: "", until: "" })}
          >
            Reset filters
          </button>
        </div>
      </details>

      {onSavedSearches && <div className="watch-actions">
        <button type="button" className="secondary-app-button" onClick={() => onSavedSearches()}><Bookmark size={16} /> Saved searches</button>
        {(query.trim() || category !== "All" || filters.landmark.trim()) && <button type="button" className="secondary-app-button" onClick={() => onSavedSearches({ q: query.trim(), landmark: filters.landmark.trim(), category: category === "All" ? undefined : category, type })}>Watch this search</button>}
      </div>}

      <div className="result-count">
        <div className="results-heading"><h2>Campus reports</h2><strong aria-live="polite">{loading ? "Searching…" : `${apiMode ? remoteTotal : filtered.length} items`}</strong></div>
        <button
          type="button"
          className="secondary-app-button browse-map-toggle"
          aria-pressed={mapVisible}
          onClick={() => setMapVisible(!mapVisible)}
        >
          <MapPin size={16} aria-hidden="true" />
          {mapVisible ? "Hide map" : "Show map"}
        </button>
      </div>

      {activeChips.length > 0 && (
        <div className="browse-active-chips" aria-label="Active filters">
          {activeChips.map((chip) => (
            <button key={chip.label} type="button" className="active-filter-chip" onClick={chip.clear}>
              <span>{chip.label}</span>
              <X size={13} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {error && filtered.length > 0 && <p className="workflow-error" role="alert">{error}</p>}
      <p className="sr-only" role="status">{loading ? "Searching campus reports." : ""}</p>

      </div>
      <div className="browse-workspace" data-map={mapVisible}>
        <div>
          <div className="masonry-grid" aria-busy={loading}>
            {loading && !filtered.length
              ? [0, 1, 2, 3].map((index) => (
                  <div key={index} className="browse-card browse-skeleton" aria-hidden="true">
                    <div className="browse-card-image" />
                    <span />
                    <span />
                  </div>
                ))
              : filtered.map((report) => (
                  <BrowseCard
                    key={report.id}
                    report={report}
                    selected={mapVisible && selectedMapReport?.id === report.id}
                    onClick={() => onOpen(report)}
                  />
                ))}
          </div>

          {!loading && !filtered.length && (
            <div className="mobile-empty">
              <Search size={25} />
              <h3>{error ? "Campus reports are unavailable" : "No matching campus reports"}</h3>
              {!error && <button type="button" className="primary-app-button" onClick={() => {
                const place = campusShortName === "UI" ? findCampusLandmark(query.trim()) : undefined;
                onReportLost({ title: place ? "" : query.trim(), location: filters.landmark || place?.name, category: category === "All" ? undefined : category });
              }}>Report a lost item</button>}
              <p>{error ? "Check your connection and try again." : "Try an item name or a UI landmark, or clear your filters."}</p>
              {error ? (
                <button type="button" className="secondary-app-button" onClick={() => setSearchRevision((revision) => revision + 1)}>
                  Retry search
                </button>
              ) : (
                activeChips.length > 0 && (
                  <button
                    type="button"
                    className="secondary-app-button"
                    onClick={() => {
                      setQuery("");
                      setCategory("All");
                      setType("all");
                      setFilters({ landmark: "", status: "", from: "", until: "" });
                    }}
                  >
                    Clear filters
                  </button>
                )
              )}
            </div>
          )}

          {apiMode && remoteReports.length < remoteTotal && (
            <button
              type="button"
              className="secondary-app-button load-more-button"
              disabled={loadingMore || loading}
              onClick={() => void loadMore()}
            >
              {loadingMore ? "Loading more..." : "Load more reports"}
            </button>
          )}
        </div>

        {mapVisible && (
          <div className="browse-map-column">
            <div className="browse-map-shell">
              <ReportMap
                reports={filtered}
                selectedId={selectedMapReport?.id ?? null}
                onSelect={(item) => setSelectedMapId(item.id)}
                onOpen={onOpen}
              />
              {selectedMapReport && (
                <div className="map-preview-sheet" aria-label="Selected map item">
                  <div className="map-preview-thumb">
                    <ReportImage report={selectedMapReport} alt="" />
                  </div>
                  <div className="map-preview-info">
                    <strong>{selectedMapReport.title}</strong>
                    <span>{selectedMapReport.type === "lost" ? "Lost" : "Found"} · {selectedMapReport.location}</span>
                    <span>{selectedMapReport.date}</span>
                  </div>
                  <div className="map-preview-actions">
                    <button type="button" className="primary-app-button" onClick={() => onOpen(selectedMapReport)}>
                      Open
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

function BrowseCard({ report, selected, onClick }: { report: ItemReport; selected?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="browse-card" data-photo={Boolean(report.image)} data-selected={selected || undefined} onClick={onClick}>
      <div className="browse-card-image">
        <ReportImage report={report} alt="" illustrate />
        <ReportKind report={report} />
        {!report.isSample && <ReportStatusBadge status={report.status} />}
      </div>
      <h3>{report.title}</h3>
      <p><MapPin size={13} aria-hidden="true" /><span>{displayReportLocation(report)}</span></p>
      <small>{report.date}</small>
    </button>
  );
}

function DetailHero({ report, images, onBack }: { report: ItemReport; images: string[]; onBack: () => void }) {
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const lightbox = useRef<HTMLDialogElement>(null);
  const activeImage = images[activeImageIndex] || images[0];
  const activeImageReport = activeImage ? { ...report, image: activeImage } : report;

  return (
    <div className="detail-gallery-wrap">
      <div className="detail-hero">
        <ReportImage report={activeImageReport} />
        <button type="button" className="overlay-back" onClick={onBack} aria-label="Go back">
          <ArrowLeft size={19} />
        </button>
        <div className="detail-fade" />
        {activeImage && <button type="button" className="enlarge-photo" onClick={() => lightbox.current?.showModal()}>Enlarge photo</button>}
        {images.length > 0 && <span className="gallery-count">{activeImageIndex + 1} / {images.length}</span>}
      </div>
      {activeImage && <dialog className="photo-dialog" ref={lightbox} aria-label="Full size item photo">
        <button onClick={() => lightbox.current?.close()}>Close photo</button>
        <ReportImage report={activeImageReport} />
      </dialog>}
      {images.length > 1 && (
        <div className="detail-photo-picker" aria-label={`Photos for ${report.title}`}>
          {images.map((image, index) => (
            <button
              type="button"
              key={image}
              className={index === activeImageIndex ? "active" : ""}
              onClick={() => setActiveImageIndex(index)}
              aria-label={`View photo ${index + 1} of ${images.length}`}
              aria-pressed={index === activeImageIndex}
            >
              <ReportImage report={{ ...report, image }} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DetailView({
  token,
  report,
  hasDirectMatch = false,
  ownReport = false,
  onManage,
  onBack,
  onClaim,
}: {
  token?: string;
  report: ItemReport;
  hasDirectMatch?: boolean;
  ownReport?: boolean;
  onManage: () => void;
  onBack: () => void;
  onClaim: () => void;
}) {
  const [shared, setShared] = useState<{ id: string; message: string }>();
  async function shareReport() {
    const url = new URL("/", window.location.origin);
    url.searchParams.set("report", report.id);
    try {
      if (navigator.share) await navigator.share({ title: report.title, url: url.href });
      else { await navigator.clipboard.writeText(url.href); setShared({ id: report.id, message: "Report link copied." }); }
    } catch (issue) {
      if (!(issue instanceof DOMException && issue.name === "AbortError")) setShared({ id: report.id, message: url.href });
    }
  }
  const [ownerCheck, setOwnerCheck] = useState<{ id: string; token: string; mine: boolean }>();
  useEffect(() => {
    if (ownReport || token === undefined || report.isSample) return;
    const controller = new AbortController();
    void getReportOwnership(token, report.id, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setOwnerCheck({ id: report.id, token, mine: data });
    }).catch(() => {});
    return () => controller.abort();
  }, [report.id, report.isSample, ownReport, token]);
  const mine = ownReport || (ownerCheck?.id === report.id && ownerCheck.token === token && ownerCheck.mine);
  const images = report.images?.length ? report.images : report.image ? [report.image] : [];
  const attrPairs = [
    report.attributes?.colour ? { label: "Colour", value: report.attributes.colour } : null,
    report.attributes?.brand ? { label: "Brand", value: report.attributes.brand } : null,
    report.attributes?.model ? { label: "Model", value: report.attributes.model } : null,
  ].filter((entry): entry is { label: string; value: string } => Boolean(entry));

  const actionLabel =
    report.type === "found"
      ? hasDirectMatch
        ? "Review & claim match"
        : "This may be mine"
      : "I found a similar item";

  return (
    <main className="mobile-page detail-page" data-photo={Boolean(images.length)}>
      <div className="detail-layout">
        <DetailHero key={report.id} report={report} images={images} onBack={onBack} />
        <div>
          <section className="detail-content">
            <div className="detail-labels">
              <ReportKind report={report} />
              <span>{report.category}</span>
              {!report.isSample && <ReportStatusBadge status={report.status} />}
            </div>
            <h1>{report.title}</h1>
            {/^[a-f\d]{24}$/i.test(report.id) && <button className="secondary-app-button" onClick={() => void shareReport()}>Share report</button>}
            {shared?.id === report.id && <p role="status">{shared.message}</p>}
            <div className="detail-meta">
              <span><MapPin size={15} /><b>{report.type === "found" ? "Found at" : "Last seen"} · {displayReportLocation(report)}</b></span>
              <span><Clock3 size={15} /><b>{report.date}</b></span>
            </div>

            {attrPairs.length > 0 && (
              <div className="detail-attributes" aria-label="Item attributes">
                {attrPairs.map((pair) => (
                  <span key={pair.label} className="detail-attribute-chip">
                    <strong>{pair.label}:</strong> {pair.value}
                  </span>
                ))}
              </div>
            )}

            {report.latitude !== undefined && report.longitude !== undefined && (
              <LocationMapPreview latitude={report.latitude} longitude={report.longitude} label={report.location} />
            )}

            {!report.isSample && (
              <div className="reporter-row">
                <span className="mini-avatar">
                  {report.reporter.split(" ").map((word) => word[0]).slice(0, 2).join("")}
                </span>
                <span><small>Reported by</small><strong>{report.reporter}</strong></span>
                <BadgeCheck size={18} />
              </div>
            )}

            <article className="detail-description">
              <h2>What we know</h2>
              <p>{report.description}</p>
            </article>

            <article className="safety-card">
              <ShieldCheck size={21} />
              {report.isSample ? (
                <div>
                  <strong>Sample report</strong>
                  <p>This example shows how item reports appear in CampusFind.</p>
                </div>
              ) : (
                <div>
                  <strong>Keep private details private</strong>
                  <p>Use a unique hidden feature to prove ownership. Never share a PIN or bank information.</p>
                </div>
              )}
            </article>
          </section>

          {!report.isSample && token !== undefined && (
            <details className="browse-filters">
              <summary>Flag this report</summary>
              <ReportReviewForm token={token} id={report.id} actions={["flag"]} />
            </details>
          )}

          {mine && <button className="secondary-app-button" onClick={onManage}>Manage my report</button>}
          {!mine && !report.isSample && report.status !== "returned" && report.status !== "archived" && (
            <div className="sticky-action">
              <button type="button" className="primary-app-button" onClick={onClaim}>
                <LockKeyhole size={18} />
                {actionLabel}
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
