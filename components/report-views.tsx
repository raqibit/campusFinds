import { campusShortName } from "@/lib/campus";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BellPlus,
  CalendarDays,
  ChevronDown,
  SlidersHorizontal,
  Map as MapIcon,
  ArrowRight,
  BadgeCheck,
  Bookmark,
  Camera,
  Clock3,
  LockKeyhole,
  MapPin,
  Search,
  Share2,
  ShieldCheck,
  X,
} from "lucide-react";
import { ReportReviewForm } from "./report-moderation";
import { ReportMap } from "./report-map";
import { campusLandmarks, findCampusLandmark } from "@/server/src/config/campus-landmarks";
import { getReportOwnership, searchReports, type ReportWatchInput } from "@/lib/api";
import { backend } from "@/lib/connection";
import type { CreatePrefill, ItemCategory, ItemReport, ReportType } from "@/lib/types";
import { categories, LocationMapPreview, ReportImage, ReportKind, ReportStatusBadge } from "@/components/report-ui";
import { reportPin } from "@/lib/nearby-landmarks";
import { displayReportLocation, mapApiReport } from "@/lib/report-mapping";

const pageSize = 18;

export function BrowseView({
  connectionRevision,
  initialQuery,
  initialCategory = "All",
  initialType = "all",
  initialLandmark = "",
  reports,
  apiMode,
  onOpen,
  activeReportId,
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
  activeReportId?: string;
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
  const paginationRequest = useRef<AbortController>(undefined);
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
        limit: pageSize,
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
      paginationRequest.current?.abort();
      paginationRequest.current = undefined;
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

  const itemCount = apiMode ? remoteTotal : filtered.length;
  const selectedMapReport = useMemo(() => {
    if (!mapVisible) return null;
    if (selectedMapId) {
      const explicit = filtered.find((item) => item.id === selectedMapId);
      if (explicit && reportPin(explicit)) return explicit;
    }
    return filtered.find(reportPin) || null;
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
    if (paginationRequest.current || loading) return;
    const controller = new AbortController();
    paginationRequest.current = controller;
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
        limit: pageSize,
        signal: controller.signal,
      });
      if (version !== requestVersion.current) return;
      setRemoteReports(items => {
        // New reports can shift page boundaries while someone browses.
        const merged = new Map(items.map(item => [item.id, item]));
        for (const item of result.data) merged.set(item._id, mapApiReport(item));
        return [...merged.values()];
      });
      setRemoteTotal(result.meta.total);
      setPage(nextPage);
    } catch (issue) {
      if (version === requestVersion.current) setError(issue instanceof Error ? issue.message : "More reports could not be loaded.");
    } finally {
      if (paginationRequest.current === controller) paginationRequest.current = undefined;
      if (version === requestVersion.current) setLoadingMore(false);
    }
  }

  return (
    <main className="mobile-page browse-page">
      <header className="discover-title">
        <div className="discover-intro">
          <h1>Find an item on campus</h1>
          <div className="browse-search">
            <Search size={20} aria-hidden />
            <input
              aria-label="Search item names, descriptions or campus locations"
              maxLength={100} enterKeyHint="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search items or landmarks"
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
            data-kind={item}
            key={item}
            className={type === item ? "active" : ""}
            aria-pressed={type === item}
            onClick={() => setType(item)}
          >
            {item === "all" ? "All reports" : item === "lost" ? "Lost" : "Found"}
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
        <summary><SlidersHorizontal size={17} aria-hidden />Filters {Object.values(filters).filter(Boolean).length || ""}
          <ChevronDown size={15} aria-hidden /></summary>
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
        {(query.trim() || category !== "All" || filters.landmark.trim()) && <button type="button" className="secondary-app-button" onClick={() => onSavedSearches({ q: query.trim(), landmark: filters.landmark.trim(), category: category === "All" ? undefined : category, type })}><BellPlus size={16} aria-hidden /> Watch this search</button>}
      </div>}

      <div className="result-count">
        <div className="results-heading"><h2>Campus reports</h2><strong aria-live="polite">{loading ? "Searching…" : error && !filtered.length ? "Unavailable" : `${itemCount} ${itemCount === 1 ? "item" : "items"}`}</strong></div>
        <button
          type="button"
          className="secondary-app-button browse-map-toggle"
          aria-pressed={mapVisible}
          onClick={() => setMapVisible(!mapVisible)}
        >
          <MapIcon size={16} aria-hidden />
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

      {error && filtered.length > 0 && <div className="workflow-error browse-retry" role="alert">
        <span>{error}</span>
        <button type="button" className="secondary-app-button" onClick={() => setSearchRevision(value => value + 1)}>Retry search</button>
      </div>}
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
                    selected={activeReportId ? activeReportId === report.id : mapVisible && selectedMapReport?.id === report.id}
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
              <p>{error || "Try an item name or a UI landmark, or clear your filters."}</p>
              {error ? (
                <button type="button" className="secondary-app-button" onClick={() => {
                  if (backend.getSnapshot().waiting) void backend.ensure(true);
                  else setSearchRevision(revision => revision + 1);
                }}>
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

          {apiMode && page * pageSize < remoteTotal && page < 500 && (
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
                    <ReportImage report={selectedMapReport} alt="" illustrate />
                  </div>
                  <div className="map-preview-info">
                    <strong>{selectedMapReport.title}</strong>
                    <span>{selectedMapReport.type === "lost" ? "Lost" : "Found"} · {selectedMapReport.location}{reportPin(selectedMapReport)?.landmark && " · Landmark centre"}</span>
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

// Opening a report can turn a wide grid into two columns. Keep the selection in
// the results pane without moving the detail pane or the saved Back position.
function revealSelectedCard(card: HTMLButtonElement | null) {
  const pane = card?.closest<HTMLElement>(".app-scroll[data-browse-detail] .discover-pane");
  if (!card || !pane || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => {
    if (!pane.clientHeight) return;
    const bounds = pane.getBoundingClientRect();
    const item = card.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom) {
      pane.scrollTop += item.top - bounds.top - Math.max(0, (bounds.height - item.height) / 2);
    }
  });
  observer.observe(pane);
  return () => observer.disconnect();
}

function BrowseCard({ report, selected, onClick }: { report: ItemReport; selected?: boolean; onClick: () => void }) {
  return (
    <button
      ref={selected ? revealSelectedCard : undefined}
      type="button"
      className="browse-card"
      aria-current={selected || undefined}
      data-photo={Boolean(report.image)}
      data-selected={selected || undefined}
      onClick={onClick}
    >
      <div className="browse-card-image">
        <ReportImage report={report} alt="" illustrate lazy />
        <div className="browse-card-labels">
          <ReportKind report={report} />
          {!report.isSample && (!report.recoverySummary || report.recoverySummary.phase === "none") &&
            <ReportStatusBadge status={report.status} />}
        </div>
      </div>
      {report.recoverySummary && report.recoverySummary.phase !== "none" && <span className="recovery-card-tag" data-phase={report.recoverySummary.phase}>
          {report.recoverySummary.phase === "returned" ? "Returned" : report.recoverySummary.phase === "awaiting_delivery" ? "Awaiting pickup" : "In talks"}
          {report.recoverySummary.claimants > 0 && <> · {report.recoverySummary.claimants} {report.recoverySummary.claimants === 1 ? "claim" : "claims"}</>}
      </span>}
      <h3>{report.title}</h3>
      <p><MapPin size={13} aria-hidden="true" /><span>{displayReportLocation(report)}</span></p>
      <small><CalendarDays size={13} aria-hidden />{report.date}</small>
    </button>
  );
}

function DetailHero({ report, images }: { report: ItemReport; images: string[] }) {
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const lightbox = useRef<HTMLDialogElement>(null);
  const activeImage = images[activeImageIndex] || images[0];
  const activeImageReport = activeImage ? { ...report, image: activeImage } : report;

  return (
    <div className="detail-gallery-wrap">
      <div className="detail-hero">
        <ReportImage report={activeImageReport} />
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
              aria-label={`View ${report.photoKinds?.[index] === "reference" ? "reference " : ""}photo ${index + 1} of ${images.length}`}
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
  const mine = ownReport || Boolean(ownerCheck && ownerCheck.id === report.id && ownerCheck.token === token && ownerCheck.mine);
  const pin = reportPin(report);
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
    <main className="mobile-page detail-page" data-photo={Boolean(images.length)} aria-labelledby="report-detail-title">
      <header className="detail-toolbar">
        <button type="button" onClick={onBack} aria-label="Go back">
          <ArrowLeft size={19} aria-hidden="true" /> Back
        </button>
        {/^[a-f\d]{24}$/i.test(report.id) && (
          <button type="button" className="detail-share" onClick={() => void shareReport()}>
            <Share2 size={17} aria-hidden="true" /> Share report
          </button>
        )}
      </header>
      {shared?.id === report.id && <p className="detail-share-result" role="status">{shared.message}</p>}
      <div className="detail-layout detail-content">
        <div className="detail-overview">
          <div className="detail-labels">
            <ReportKind report={report} />
            <span>{report.category}</span>
            {!report.isSample && <ReportStatusBadge status={report.status} />}
            {report.recoverySummary && report.recoverySummary.phase !== "none" && <span className="recovery-detail-tag" data-phase={report.recoverySummary.phase}>
              {report.recoverySummary.phase === "returned" ? "Returned" : report.recoverySummary.phase === "awaiting_delivery" ? "Awaiting pickup" : "Negotiating"}
              {report.recoverySummary.claimants > 0 && <> · {report.recoverySummary.claimants} {report.recoverySummary.claimants === 1 ? "claim" : "claims"}</>}
            </span>}
          </div>
          <h1 id="report-detail-title">{report.title}</h1>
          <div className="detail-meta">
            <span><MapPin size={15} /><b>{!report.locationUnknown && (report.type === "found" ? "Found at · " : "Last seen · ")}{displayReportLocation(report)}</b></span>
            <span><Clock3 size={15} /><b>{report.date}</b></span>
          </div>
        </div>
        {images.length > 0 && <DetailHero report={report} images={images} />}
        <div className="detail-body">
          <section>
            {attrPairs.length > 0 && (
              <div className="detail-attributes" aria-label="Item attributes">
                {attrPairs.map((pair) => (
                  <span key={pair.label} className="detail-attribute-chip">
                    <strong>{pair.label}:</strong> {pair.value}
                  </span>
                ))}
              </div>
            )}

            {pin && <>
              <LocationMapPreview latitude={pin.latitude} longitude={pin.longitude} label={report.location} />
              <small>{pin.landmark ? "Approximate landmark centre" : "Approximate report location"}</small>
            </>}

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
            <div className="detail-action">
              <button type="button" className="primary-app-button" onClick={onClaim}>
                {report.type === "lost" ? <Camera size={18} aria-hidden /> : <LockKeyhole size={18} aria-hidden />}
                {actionLabel}
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
