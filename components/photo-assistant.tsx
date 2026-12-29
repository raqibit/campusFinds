import Link from "next/link";
import { useEffect, useState } from "react";
import { Sparkles, Undo2 } from "lucide-react";
import { apiConfigured, searchReports } from "@/lib/api";
import type { PhotoSuggestion, SuggestedFields } from "@/lib/found-photo";
import { photoLeads } from "@/lib/photo-leads";
import styles from "./found-report.module.css";

export function SuggestedDetails({ fields, undo, preview = false }: {
  fields: SuggestedFields; undo: () => void; preview?: boolean;
}) {
  if (!Object.keys(fields).length) return null;
  const label = fields.title || [fields.colour, fields.category].filter(Boolean).join(" · ");
  return <div className={styles.assist}>
    <div role="status" className={styles.suggestionText}>
      <strong><Sparkles size={16} aria-hidden />{preview ? "From your photo" : "Suggested details"}</strong>
      {preview && label && <b>{label}</b>}
      {preview && fields.description && <span>{fields.description}</span>}
      <small>{preview ? "Check and edit these details in the next steps." : "Edit any field. Undo keeps your changes."}</small>
    </div>
    <button type="button" onClick={undo} aria-label="Undo suggested details"><Undo2 size={16} aria-hidden /> Undo</button>
  </div>;
}

export function PhotoAssistant({ hint, fields, undo, waiting, date }: {
  hint: PhotoSuggestion | null | undefined; fields: SuggestedFields; undo: () => void; waiting: boolean; date?: string;
}) {
  const [leads, setLeads] = useState<ReturnType<typeof photoLeads> | null>();
  useEffect(() => {
    if (!apiConfigured || waiting || !date || !hint?.category || leads !== undefined) return;
    const request = new AbortController();
    void searchReports({ type: "lost", category: hint.category, limit: 24, signal: request.signal })
      .then(result => {
        if (!request.signal.aborted) setLeads(photoLeads(result.data, hint, date));
      }).catch(() => { if (!request.signal.aborted) setLeads(null); });
    return () => request.abort();
  }, [hint, waiting, date, leads]);

  return <section className={styles.photoHints} aria-label="First photo suggestions">
    {Object.keys(fields).length ? <SuggestedDetails fields={fields} undo={undo} preview /> :
      <small role="status">{hint === undefined ? "Checking the cover photo on this device…"
        : hint ? "Your own details are unchanged." : "No clear match. You can enter the details yourself."}</small>}
    {date && apiConfigured && hint?.category && <div aria-live="polite">
      {leads === undefined ? waiting ? "Waiting to check lost reports." : "Checking recent lost reports…"
        : leads === null ? "You can check lost reports again at review."
        : leads.length ? <><strong>Possible lost reports</strong>
          {leads.map(({ report, recent, sameColour }) => <Link key={report._id} prefetch={false}
            href={"/?report=" + encodeURIComponent(report._id)} target="_blank" rel="noopener">
            <span>{report.title} ↗</span>
            <small>{report.location.label} · Same category{sameColour && " and colour"}{recent && " · Within 3 days"}</small>
          </Link>)}</> : null}
    </div>}
  </section>;
}
