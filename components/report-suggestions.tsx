import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiConfigured, searchReports, type ApiReport } from "@/lib/api";
import type { ReportDraft } from "@/lib/report-draft";
import { findCampusLandmark } from "@/server/src/config/campus-landmarks";
import styles from "./report-suggestions.module.css";

type Props = { draft: ReportDraft; waiting?: boolean };

function compareReports(draft: ReportDraft, reports: ApiReport[]) {
  const landmark = draft.locationUnknown ? undefined : findCampusLandmark(draft.location);
  const date = draft.dateUnknown ? NaN : Date.parse(draft.date);
  const words = new Set(draft.title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  words.delete(draft.category.toLowerCase());

  return reports
    .filter(item => !item.isSample && !item.reserved && item.type !== draft.type && ["open", "matched"].includes(item.status))
    .map(item => {
      const reasons: string[] = [];
      if (item.category === draft.category) reasons.push("Same category");
      if (landmark && !item.location.unknown && findCampusLandmark(item.location.label)?.name === landmark.name) {
        reasons.push("Same landmark");
      }
      if (item.happenedAt && Math.abs(Date.parse(item.happenedAt) - date) <= 2 * 86_400_000) {
        reasons.push("Dates within two days");
      }
      for (const key of ["colour", "brand", "model"] as const) {
        const attribute = draft[key].trim().toLowerCase();
        if (attribute && attribute === item.attributes?.[key]?.trim().toLowerCase()) reasons.push("Same " + key);
      }
      const title = item.title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu);
      if (title?.some(word => words.has(word))) reasons.push("Similar wording");
      return { item, reasons };
    })
    .filter(row => row.reasons.length > 0)
    .sort((a, b) => b.reasons.length - a.reasons.length);
}

export function ReportSuggestions(props: Props) {
  if (!apiConfigured) return null;
  const { draft } = props;
  return <Suggestions key={[draft.submissionId, draft.type, draft.category].join(":")} {...props} />;
}

function Suggestions({ draft, waiting }: Props) {
  const [items, setItems] = useState<ApiReport[]>();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const opposite = draft.type === "lost" ? "found" : "lost";
  const results = items && compareReports(draft, items);
  const visible = results?.filter(row => !dismissed.includes(row.item._id)).slice(0, 3);

  useEffect(() => () => request.current?.abort(), []);

  async function check() {
    if (request.current || !draft.category) return;
    setExpanded(true);
    if (items) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      // Rank on the device. Keep the draft, precise location and private clues off the query string.
      const result = await searchReports({
        category: draft.category, type: opposite, limit: 24, signal: controller.signal,
      });
      if (!controller.signal.aborted) setItems(result.data);
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Related reports could not be loaded.");
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  }

  function resume() {
    request.current?.abort();
    request.current = undefined;
    setLoading(false);
    setExpanded(false);
    trigger.current?.focus();
  }

  return <section className={styles.panel} aria-label="Related campus reports">
    <button ref={trigger} type="button" className="secondary-app-button" disabled={waiting || !draft.category}
      aria-expanded={expanded} onClick={expanded ? resume : () => void check()}>
      {expanded ? "Continue posting" : "View possible matches"}
    </button>
    {expanded && <>
      {loading && <p role="status">Checking recent {opposite} reports…</p>}
      {error && <div role="alert">
        <p>{error}</p>
        <button type="button" className="secondary-app-button" disabled={waiting} onClick={() => void check()}>Retry</button>
      </div>}
      {results && visible && <>
        <p role="status">{!results.length ? `No recent active ${opposite} reports in this category.`
          : !visible.length ? "All suggestions dismissed for this draft."
            : "Open a report in a new tab to compare. Your draft stays here."}</p>
        {visible.length > 0 && <ul>
          {visible.map(({ item, reasons }) => <li key={item._id}>
            <Link href={`/?report=${encodeURIComponent(item._id)}`} prefetch={false} target="_blank" rel="noopener noreferrer">
              {item.title}<span className="sr-only"> (opens in a new tab)</span>
            </Link>
            <p>{opposite === "lost" ? "Last seen" : "Found"} · {item.location.unknown ? "Place unknown" : item.location.label}</p>
            <small>{reasons.join(" · ")}</small>
            <button type="button" aria-label={`Dismiss ${item.title}`} disabled={waiting} onClick={() => {
              setDismissed(current => [...current, item._id]);
              trigger.current?.focus();
            }}>Dismiss</button>
          </li>)}
        </ul>}
        {dismissed.length > 0 && <button type="button" disabled={waiting} onClick={() => setDismissed([])}>Show dismissed</button>}
      </>}
    </>}
  </section>;
}
