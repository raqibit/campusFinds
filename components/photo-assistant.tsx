import Link from "next/link";
import { useEffect, useState } from "react";
import { apiConfigured, searchReports } from "@/lib/api";
import { suggestPhoto, type PhotoSuggestion } from "@/lib/found-photo";
import { photoLeads } from "@/lib/photo-leads";
import styles from "./found-report.module.css";

export function PhotoAssistant({ url, waiting, date, onAccept }: {
  url: string; waiting: boolean; date: string; onAccept: (hint: PhotoSuggestion) => void;
}) {
  const [hint, setHint] = useState<PhotoSuggestion | null>();
  const [leads, setLeads] = useState<ReturnType<typeof photoLeads> | null>();
  useEffect(() => {
    let active = true;
    void suggestPhoto(url).catch(() => null).then(result => { if (active) setHint(result); });
    return () => { active = false; };
  }, [url]);

  useEffect(() => {
    if (!apiConfigured || waiting || !hint?.category || leads !== undefined) return;
    const request = new AbortController();
    void searchReports({ type: "lost", category: hint.category, limit: 24, signal: request.signal })
      .then(result => {
        if (!request.signal.aborted) setLeads(photoLeads(result.data, hint, date));
      }).catch(() => { if (!request.signal.aborted) setLeads(null); });
    return () => request.abort();
  }, [hint, waiting, date, leads]);

  return <div className={styles.assist} role="region" aria-label="First photo suggestions">
    <div role="status">
      {hint === undefined ? "Checking the first photo on this device…" : !hint
        ? "No clear suggestion. Add the details yourself or try a plain background."
        : <>First photo · <strong>{hint.title || hint.colour}</strong>?</>}
    </div>
    {hint && <button type="button" onClick={() => onAccept(hint)}>
      {hint.category ? "Use suggested details" : "Use suggested colour"}
    </button>}
    {hint && <small>Only blank fields will be filled. Check the details before publishing.</small>}
    {apiConfigured && hint?.category && <div aria-live="polite">
      {leads === undefined ? waiting ? "Waiting to check lost reports." : "Checking recent lost reports…"
        : leads === null ? "Lost reports unavailable. You can check again at review."
        : leads.length ? <><strong>Possible lost reports</strong>
          {leads.map(({ report, recent, sameColour }) => <Link key={report._id} prefetch={false}
            href={"/?report=" + encodeURIComponent(report._id)} target="_blank" rel="noopener">
            <span>{report.title} ↗</span>
            <small>{report.location.label} · Same category{sameColour && " and colour"}{recent && " · Within 3 days"}</small>
          </Link>)}</> : "No close leads in recent lost reports."}
    </div>}
  </div>;
}
